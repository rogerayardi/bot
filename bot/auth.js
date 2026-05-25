// bot/auth.js
// Manejo de autenticación: vinculación por código, lookup de usuario

import { supabase } from './index.js';

// ── VERIFICAR SI UN CHAT ESTÁ VINCULADO ───────────────────────
export async function getUserByChatId(chatId) {
  const { data, error } = await supabase
    .from('bot_users')
    .select('*')
    .eq('telegram_chat_id', chatId)
    .eq('activo', true)
    .maybeSingle();

  if (error) {
    console.error('Error al buscar usuario:', error.message);
    return null;
  }
  return data;
}

// ── VINCULAR USUARIO CON CÓDIGO ───────────────────────────────
export async function linkUserWithCode(chatId, username, code) {
  // 1. Verificar que el código existe, no fue usado y no expiró
  const { data: linkCode, error: codeError } = await supabase
    .from('bot_link_codes')
    .select('*')
    .eq('code', code.toUpperCase().trim())
    .eq('usado', false)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (codeError || !linkCode) {
    return { ok: false, error: 'Código inválido o expirado. Pedile uno nuevo al administrador.' };
  }

  // 2. Verificar que este chat_id no esté ya vinculado
  const existing = await getUserByChatId(chatId);
  if (existing) {
    return { ok: false, error: 'Este chat ya está vinculado como ' + existing.nombre + ' (' + existing.role + ').' };
  }

  // 3. Crear el usuario en bot_users
  const { data: newUser, error: insertError } = await supabase
    .from('bot_users')
    .insert({
      telegram_chat_id: chatId,
      telegram_username: username || null,
      nombre: linkCode.nombre || username || 'Usuario',
      role:   linkCode.role,
      activo: true,
    })
    .select()
    .single();

  if (insertError) {
    console.error('Error al crear usuario:', insertError.message);
    return { ok: false, error: 'Error al registrar. Intentá de nuevo.' };
  }

  // 4. Marcar el código como usado
  await supabase
    .from('bot_link_codes')
    .update({ usado: true })
    .eq('id', linkCode.id);

  return { ok: true, user: newUser };
}

// ── REVOCAR ACCESO ────────────────────────────────────────────
export async function revokeUser(chatId) {
  const { error } = await supabase
    .from('bot_users')
    .update({ activo: false })
    .eq('telegram_chat_id', chatId);

  return !error;
}

// ── RATE LIMITING ─────────────────────────────────────────────
// Mapa en memoria: chatId → [timestamps]
const rateLimitMap = new Map();
const LIMIT = parseInt(process.env.RATE_LIMIT_PER_HOUR || '20');

export function checkRateLimit(chatId) {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000; // 1 hora

  if (!rateLimitMap.has(chatId)) {
    rateLimitMap.set(chatId, []);
  }

  // Limpiar entradas viejas
  const timestamps = rateLimitMap.get(chatId).filter(t => now - t < windowMs);
  rateLimitMap.set(chatId, timestamps);

  if (timestamps.length >= LIMIT) {
    const oldest = timestamps[0];
    const minutosRestantes = Math.ceil((windowMs - (now - oldest)) / 60000);
    return { ok: false, minutosRestantes };
  }

  timestamps.push(now);
  return { ok: true, restantes: LIMIT - timestamps.length };
}
