// bot/formatter.js
// Segunda llamada a Claude: convierte los datos crudos en texto
// legible y amigable para el chat de Telegram.

const ANTHROPIC_API = 'https://api.anthropic.com/v1/messages';

const FORMAT_SYSTEM = `
Sos el asistente de un sistema de gestión de alquileres.
Recibís datos JSON de la base de datos y los convertís en mensajes
claros, concisos y bien formateados para Telegram.

REGLAS DE FORMATO:
- Usá emojis con moderación para hacer el texto más legible
- Usá *texto* para negrita (formato Telegram MarkdownV2)
- Los montos siempre en "Bs. X.XXX" con puntos de miles
- Las fechas en formato DD/MM/YYYY
- Máximo 4000 caracteres (límite de Telegram)
- Si hay muchos registros, mostrá los más relevantes y avisá cuántos hay en total
- Si hay un error en los datos, informalo claramente
- Respondé en español neutro, tono profesional pero amigable
- No uses bloques de código ni tablas markdown complejas
- Para listas, usá • al inicio de cada ítem
- Separadores de sección: usa una línea con ─────────────
`;

export async function formatearRespuesta(accion, datos, consultaOriginal) {
  // Si hay un error del executor, formatear directamente sin llamar a Claude
  if (datos.tipo === 'error' || datos.tipo === 'denegado') {
    const emoji = datos.tipo === 'denegado' ? '🚫' : '⚠️';
    return `${emoji} ${datos.mensaje}`;
  }

  const prompt = `
Consulta original del usuario: "${consultaOriginal}"
Acción ejecutada: ${accion}
Datos obtenidos: ${JSON.stringify(datos.datos, null, 2)}

Convertí estos datos en una respuesta clara y bien formateada para Telegram.
`;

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
        max_tokens: 1024,
        system:     FORMAT_SYSTEM,
        messages: [
          { role: 'user', content: prompt }
        ],
      }),
    });
  } catch (err) {
    console.error('Error de red al formatear:', err.message);
    return formatearFallback(accion, datos.datos);
  }

  if (!response.ok) {
    console.error('Error al formatear con Claude:', response.status);
    return formatearFallback(accion, datos.datos);
  }

  const data = await response.json();
  return data?.content?.[0]?.text || formatearFallback(accion, datos.datos);
}

// ── FALLBACK: formateo básico sin IA ─────────────────────────
// Se usa si Claude falla, para no dejar al usuario sin respuesta
function formatearFallback(accion, datos) {
  if (!datos) return '⚠️ Sin datos disponibles.';

  if (datos.error) return `⚠️ ${datos.error}`;

  const fmt = n => new Intl.NumberFormat('es-BO', { minimumFractionDigits: 0 }).format(n || 0);

  switch (accion) {
    case 'balance_general': {
      const lines = (datos.propiedades || []).map(p =>
        `• ${p.propiedad}: Bs. ${fmt(p.balance)}`
      );
      return `💰 *Balance General*\n\n${lines.join('\n')}\n\n─────────────\n*Total: Bs. ${fmt(datos.totalBalance)}*`;
    }

    case 'balance_propiedad': {
      return `💰 *${datos.propiedad}*\n\nIngresos: Bs. ${fmt(datos.ingresos)}\nEgresos: Bs. ${fmt(datos.egresos)}\n─────────────\n*Balance: Bs. ${fmt(datos.balance)}*`;
    }

    case 'egresos_periodo':
    case 'ingresos_periodo': {
      const tipo = accion === 'egresos_periodo' ? 'Egresos' : 'Ingresos';
      const emoji = accion === 'egresos_periodo' ? '📤' : '📥';
      const catLines = Object.entries(datos.porCategoria || {})
        .sort((a,b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k, v]) => `• ${k}: Bs. ${fmt(v)}`);
      return `${emoji} *${tipo} — ${datos.propiedad}*\n${datos.desde} → ${datos.hasta}\n\n${catLines.join('\n')}\n\n─────────────\n*Total: Bs. ${fmt(datos.total)}* (${datos.cantidad} movimientos)`;
    }

    case 'pagos_inquilino': {
      const lines = (datos.pagos || []).map(p => {
        const periodo = p.recibo_data?.periodo || p.recibo_data?.periodos?.[0] || '-';
        return `• ${p.fecha} | ${p.categoria} | ${periodo} | Bs. ${fmt(p.monto)}`;
      });
      return `🧾 *Últimos pagos — ${datos.inquilino?.nombre}*\n\n${lines.join('\n') || 'Sin pagos registrados.'}`;
    }

    case 'estado_cuenta_inquilino': {
      const estado = datos.alDia ? '✅ Al día' : `⚠️ Saldo pendiente: Bs. ${fmt(datos.saldo)}`;
      return `📋 *Estado de cuenta — ${datos.inquilino?.nombre}*\nMes: ${datos.mes}\n\nMonto mensual: Bs. ${fmt(datos.montoMensual)}\nPagado: Bs. ${fmt(datos.pagadoEsteMes)}\n\n${estado}`;
    }

    case 'contratos_activos': {
      const lines = (datos.contratos || []).slice(0, 10).map(c => {
        const prop = c.ambientes?.propiedades?.nombre || '?';
        const amb  = c.ambientes?.nombre || '?';
        const inqs = (c.contrato_inquilinos || []).map(ci => ci.inquilinos?.nombre).filter(Boolean).join(', ');
        return `• ${prop} / ${amb} — ${inqs} — Bs. ${fmt(c.monto_alquiler)}/mes — vence ${c.fecha_vencimiento}`;
      });
      return `📄 *Contratos activos* (${datos.contratos?.length})\n\n${lines.join('\n')}`;
    }

    default:
      return `✅ Consulta ejecutada: *${accion}*\n\n${JSON.stringify(datos, null, 2).slice(0, 500)}`;
  }
}
