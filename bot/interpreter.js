// bot/interpreter.js
// Primera llamada a Claude: convierte la consulta natural en acción estructurada

import { buildSystemPrompt } from './prompts/system.js';

const ANTHROPIC_API = 'https://api.anthropic.com/v1/messages';

export async function interpretarConsulta(texto, rol) {
  const fechaHoy = new Date().toISOString().slice(0, 10);
  const systemPrompt = buildSystemPrompt(rol, fechaHoy);

  let response;
  try {
    response = await fetch(ANTHROPIC_API, {
      method: 'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5-20251001',
        max_tokens: 512,
        system:     systemPrompt,
        messages: [
          { role: 'user', content: texto }
        ],
      }),
    });
  } catch (err) {
    console.error('Error de red al llamar a Claude:', err.message);
    throw new Error('No pude conectarme con el servicio de IA. Intentá de nuevo.');
  }

  if (!response.ok) {
    const errBody = await response.text().catch(() => '');
    console.error('Claude API error:', response.status, errBody);
    throw new Error('Error del servicio de IA (' + response.status + ').');
  }

  const data = await response.json();
  const rawText = data?.content?.[0]?.text || '';

  // Limpiar posibles bloques de código que Claude agregue por error
  const cleaned = rawText
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    console.error('Claude devolvió JSON inválido:', rawText);
    throw new Error('No entendí esa consulta. ¿Podés reformularla?');
  }

  // Validación básica de la estructura
  if (!parsed.accion) {
    throw new Error('No pude determinar qué información necesitás. ¿Podés ser más específico?');
  }

  return parsed;
}
