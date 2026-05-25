// bot/index.js
// Servidor principal: recibe webhooks de Telegram,
// orquesta interpretación → ejecución → formateo.

import 'dotenv/config';
import express   from 'express';
import { createClient } from '@supabase/supabase-js';
import { getUserByChatId, linkUserWithCode, checkRateLimit } from './auth.js';
import { interpretarConsulta } from './interpreter.js';
import { ejecutarAccion }      from './executor.js';
import { formatearRespuesta }  from './formatter.js';

// ── SUPABASE (exportado para que lo usen los otros módulos) ───
export const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY   // service_role key, no anon
);

// ── TELEGRAM ──────────────────────────────────────────────────
const BOT_TOKEN   = process.env.TELEGRAM_BOT_TOKEN;
const WEBHOOK_URL = process.env.WEBHOOK_URL;
const TG_API      = `https://api.telegram.org/bot${BOT_TOKEN}`;

// Helper para llamadas a la API de Telegram
async function tgCall(method, body) {
  const res = await fetch(`${TG_API}/${method}`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(body),
  });
  return res.json();
}

async function sendMessage(chatId, text, extra = {}) {
  // Telegram tiene límite de 4096 chars por mensaje
  const chunks = splitMessage(text);
  for (const chunk of chunks) {
    await tgCall('sendMessage', {
      chat_id:    chatId,
      text:       chunk,
      parse_mode: 'Markdown',
      ...extra,
    });
  }
}

// Dividir mensajes largos en chunks de 4000 chars
function splitMessage(text, maxLen = 4000) {
  if (text.length <= maxLen) return [text];
  const chunks = [];
  let i = 0;
  while (i < text.length) {
    // Intentar cortar en salto de línea para no romper palabras
    let end = Math.min(i + maxLen, text.length);
    if (end < text.length) {
      const lastNl = text.lastIndexOf('\n', end);
      if (lastNl > i) end = lastNl;
    }
    chunks.push(text.slice(i, end));
    i = end;
  }
  return chunks;
}

// ── EXPRESS ───────────────────────────────────────────────────
const app = express();
app.use(express.json());

// Health check
app.get('/', (req, res) => res.json({ ok: true, service: 'gestor-alquileres-bot' }));

// Webhook de Telegram
app.post('/webhook', async (req, res) => {
  // Responder 200 inmediatamente para que Telegram no reintente
  res.sendStatus(200);

  const update = req.body;

  // Solo procesamos mensajes de texto
  const message = update?.message;
  if (!message?.text) return;

  const chatId   = message.chat.id;
  const username = message.from?.username || message.from?.first_name || '';
  const text     = message.text.trim();

  try {
    await procesarMensaje(chatId, username, text);
  } catch (err) {
    console.error('Error procesando mensaje:', err);
    await sendMessage(chatId, '⚠️ Ocurrió un error inesperado. Intentá de nuevo en unos segundos.');
  }
});

// ── PROCESADOR PRINCIPAL ──────────────────────────────────────
async function procesarMensaje(chatId, username, text) {

  // ── COMANDOS ESPECIALES ──────────────────────────────────
  if (text === '/start') {
    return handleStart(chatId, username);
  }

  if (text.startsWith('/vincular ')) {
    const code = text.replace('/vincular ', '').trim();
    return handleVincular(chatId, username, code);
  }

  if (text === '/desvincular') {
    return handleDesvincular(chatId);
  }

  if (text === '/ayuda' || text === '/help') {
    return handleAyuda(chatId);
  }

  if (text === '/estado') {
    return handleEstado(chatId);
  }

  // ── VERIFICAR VINCULACIÓN ────────────────────────────────
  const user = await getUserByChatId(chatId);

  if (!user) {
    return sendMessage(chatId,
      '🔒 *No estás vinculado al sistema.*\n\n' +
      'Para acceder, pedile al administrador que genere un código de vinculación ' +
      'desde la app web, luego enviame:\n\n' +
      '`/vincular TUCODIGO`'
    );
  }

  // ── RATE LIMITING ────────────────────────────────────────
  const rl = checkRateLimit(chatId);
  if (!rl.ok) {
    return sendMessage(chatId,
      `⏳ Alcanzaste el límite de consultas. Podés hacer ${process.env.RATE_LIMIT_PER_HOUR || 20} consultas por hora.\n` +
      `Intentá de nuevo en ${rl.minutosRestantes} minutos.`
    );
  }

  // ── MOSTRAR "ESCRIBIENDO..." ─────────────────────────────
  await tgCall('sendChatAction', { chat_id: chatId, action: 'typing' });

  // ── PASO 1: INTERPRETAR ──────────────────────────────────
  let interpretacion;
  try {
    interpretacion = await interpretarConsulta(text, user.role);
  } catch (err) {
    return sendMessage(chatId, `❓ ${err.message}`);
  }

  console.log(`[${user.nombre}/${user.role}] "${text}" → ${interpretacion.accion}`);

  // ── PASO 2: EJECUTAR ─────────────────────────────────────
  await tgCall('sendChatAction', { chat_id: chatId, action: 'typing' });

  const resultado = await ejecutarAccion(interpretacion, user.role);

  // ── PASO 3: FORMATEAR Y ENVIAR ───────────────────────────
  const respuesta = await formatearRespuesta(
    interpretacion.accion,
    resultado,
    text
  );

  await sendMessage(chatId, respuesta);

  // Log de uso (opcional, útil para debugging)
  console.log(`[${user.nombre}] Consulta completada: ${interpretacion.accion}`);
}

// ── HANDLERS DE COMANDOS ──────────────────────────────────────

async function handleStart(chatId, username) {
  const user = await getUserByChatId(chatId);

  if (user) {
    return sendMessage(chatId,
      `👋 ¡Hola de nuevo, *${user.nombre}*!\n\n` +
      `Rol: ${user.role === 'admin' ? '🔑 Administrador' : '👁 Visualizador'}\n\n` +
      `Podés hacerme preguntas sobre tus propiedades, inquilinos y movimientos.\n` +
      `Escribe /ayuda para ver qué podés consultar.`
    );
  }

  return sendMessage(chatId,
    '👋 *Bienvenido al asistente del Gestor de Alquileres*\n\n' +
    'Para acceder, necesitás un código de vinculación.\n\n' +
    '📋 *¿Cómo obtenerlo?*\n' +
    '1. El administrador genera el código desde la app web\n' +
    '2. Te lo comparte\n' +
    '3. Enviame: `/vincular TUCODIGO`\n\n' +
    '_Los códigos expiran en 24 horas._'
  );
}

async function handleVincular(chatId, username, code) {
  if (!code) {
    return sendMessage(chatId, '⚠️ Usá: `/vincular TUCODIGO`');
  }

  const result = await linkUserWithCode(chatId, username, code);

  if (!result.ok) {
    return sendMessage(chatId, `❌ ${result.error}`);
  }

  const rol = result.user.role === 'admin' ? '🔑 Administrador' : '👁 Visualizador';
  return sendMessage(chatId,
    `✅ *¡Vinculación exitosa!*\n\n` +
    `Nombre: ${result.user.nombre}\n` +
    `Rol: ${rol}\n\n` +
    `Ya podés hacerme consultas. Escribe /ayuda para ver qué podés preguntar.`
  );
}

async function handleDesvincular(chatId) {
  const user = await getUserByChatId(chatId);
  if (!user) {
    return sendMessage(chatId, 'No tenés ninguna cuenta vinculada.');
  }

  const { error } = await supabase
    .from('bot_users')
    .update({ activo: false })
    .eq('telegram_chat_id', chatId);

  if (error) {
    return sendMessage(chatId, '⚠️ Error al desvincular. Contactá al administrador.');
  }

  return sendMessage(chatId, '👋 Tu cuenta fue desvinculada. Hasta pronto.');
}

async function handleEstado(chatId) {
  const user = await getUserByChatId(chatId);
  if (!user) {
    return sendMessage(chatId, '❌ No estás vinculado. Usá `/vincular TUCODIGO`.');
  }

  const rl = checkRateLimit(chatId);
  return sendMessage(chatId,
    `📊 *Tu estado*\n\n` +
    `Nombre: ${user.nombre}\n` +
    `Rol: ${user.role === 'admin' ? '🔑 Administrador' : '👁 Visualizador'}\n` +
    `Consultas restantes (hora): ${rl.restantes ?? 0}\n`
  );
}

async function handleAyuda(chatId) {
  const user = await getUserByChatId(chatId);
  const rol  = user?.role || 'viewer';

  const ejemplosAdmin = [
    '"Dame el balance general"',
    '"¿Cuánto tenemos en la Villarroel?"',
    '"Egresos de servicios básicos de este año"',
    '"Reporte del inquilino García últimos 3 meses"',
    '"Los dos últimos pagos de Juan Pérez"',
    '"Contratos que vencen en 30 días"',
    '"Salarios de mayo 2026"',
    '"Ajustes de balance de la Cochabamba"',
  ];

  const ejemplosViewer = [
    '"Egresos de servicios básicos de este año"',
    '"Reporte del inquilino García últimos 3 meses"',
    '"Los dos últimos pagos de Juan Pérez"',
    '"¿Pagó Pedro este mes?"',
    '"Contratos activos"',
    '"Obras en curso"',
    '"Lista de propiedades"',
  ];

  const ejemplos = rol === 'admin' ? ejemplosAdmin : ejemplosViewer;

  return sendMessage(chatId,
    `🤖 *¿Qué puedo consultar?*\n\n` +
    `Haceme preguntas en lenguaje natural. Por ejemplo:\n\n` +
    ejemplos.map(e => `• ${e}`).join('\n') +
    `\n\n_Podés preguntar por fechas específicas, rangos, propiedades concretas, etc._\n\n` +
    `*Comandos disponibles:*\n` +
    `/estado — Ver tu rol y límite de consultas\n` +
    `/desvincular — Quitar acceso a este chat\n` +
    `/ayuda — Este mensaje`
  );
}

// ── REGISTRAR WEBHOOK ─────────────────────────────────────────
async function registerWebhook() {
  if (!WEBHOOK_URL) {
    console.log('⚠️  WEBHOOK_URL no configurado. Operando en modo polling (solo para desarrollo).');
    return;
  }

  const url = `${WEBHOOK_URL}/webhook`;
  const res = await tgCall('setWebhook', { url });
  if (res.ok) {
    console.log(`✅ Webhook registrado: ${url}`);
  } else {
    console.error('❌ Error al registrar webhook:', res.description);
  }
}

// ── ARRANQUE ──────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || '3000');

app.listen(PORT, async () => {
  console.log(`🤖 Bot servidor corriendo en puerto ${PORT}`);
  console.log(`📡 Supabase: ${process.env.SUPABASE_URL}`);

  await registerWebhook();
});
