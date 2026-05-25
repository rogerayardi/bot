// bot/actions/contratos.js

import { supabase } from '../index.js';

// ── CONTRATOS ACTIVOS ─────────────────────────────────────────
export async function contratosActivos(params) {
  let ampIds = null;

  if (params.propiedad) {
    const { data: props } = await supabase
      .from('propiedades')
      .select('id')
      .ilike('nombre', `%${params.propiedad}%`);

    if (props?.length) {
      const { data: amps } = await supabase
        .from('ambientes')
        .select('id')
        .eq('propiedad_id', props[0].id);
      ampIds = (amps || []).map(a => a.id);
    }
  }

  let query = supabase
    .from('contratos')
    .select(`
      id, monto_alquiler, monto_expensas, dia_pago,
      fecha_inicio, fecha_vencimiento, estado,
      ambientes(nombre, propiedades(nombre)),
      contrato_inquilinos(inquilinos(nombre))
    `)
    .eq('estado', 'activo')
    .order('fecha_vencimiento', { ascending: true });

  if (ampIds) query = query.in('ambiente_id', ampIds);

  const { data, error } = await query;
  if (error) throw new Error('Error al obtener contratos: ' + error.message);

  return { contratos: data || [] };
}

// ── CONTRATOS PRÓXIMOS A VENCER ───────────────────────────────
export async function contratosVencer(params) {
  const dias = params.dias || 30;
  const hasta = new Date();
  hasta.setDate(hasta.getDate() + dias);
  const hastaStr = hasta.toISOString().slice(0, 10);
  const hoyStr   = new Date().toISOString().slice(0, 10);

  const { data, error } = await supabase
    .from('contratos')
    .select(`
      id, monto_alquiler, fecha_vencimiento, estado,
      ambientes(nombre, propiedades(nombre)),
      contrato_inquilinos(inquilinos(nombre))
    `)
    .eq('estado', 'activo')
    .gte('fecha_vencimiento', hoyStr)
    .lte('fecha_vencimiento', hastaStr)
    .order('fecha_vencimiento', { ascending: true });

  if (error) throw new Error('Error al obtener contratos: ' + error.message);

  return { contratos: data || [], dias };
}

// ── LISTA DE PROPIEDADES ──────────────────────────────────────
export async function listaPropiedades() {
  const { data: props, error } = await supabase
    .from('propiedades')
    .select('id, nombre, direccion')
    .order('nombre');

  if (error) throw new Error('Error al obtener propiedades: ' + error.message);

  // Obtener balance rápido de cada una
  const { data: movs } = await supabase
    .from('movimientos')
    .select('tipo, monto, propiedad_id');

  const resultado = (props || []).map(p => {
    const mp = (movs || []).filter(m => m.propiedad_id === p.id);
    const ing = mp.filter(m => m.tipo === 'ingreso').reduce((a, m) => a + (m.monto || 0), 0);
    const egr = mp.filter(m => m.tipo === 'egreso').reduce((a, m) => a + (m.monto || 0), 0);
    return { ...p, balance: ing - egr };
  });

  return { propiedades: resultado };
}

// ── PRESUPUESTOS ──────────────────────────────────────────────
export async function presupuestos(params) {
  let query = supabase
    .from('presupuestos')
    .select('*, propiedades(nombre)')
    .order('fecha_limite', { ascending: true });

  if (params.estado && params.estado !== 'todos') {
    query = query.eq('estado', params.estado);
  }

  const { data, error } = await query;
  if (error) throw new Error('Error al obtener presupuestos: ' + error.message);

  return { presupuestos: data || [] };
}

// ── OBRAS ACTIVAS ─────────────────────────────────────────────
export async function obrasActivas(params) {
  let query = supabase
    .from('obras')
    .select('id, nombre, descripcion, fecha_inicio, fecha_conclusion, notas')
    .order('fecha_inicio', { ascending: false });

  if (params.solo_activas) {
    query = query.is('fecha_conclusion', null);
  }

  const { data: obras, error } = await query;
  if (error) throw new Error('Error al obtener obras: ' + error.message);

  // Gastos por obra
  const { data: movs } = await supabase
    .from('movimientos')
    .select('obra_id, monto, categoria')
    .eq('tipo', 'egreso')
    .not('obra_id', 'is', null);

  const resultado = (obras || []).map(o => {
    const gastos = (movs || []).filter(m => m.obra_id === o.id);
    const total  = gastos.reduce((a, m) => a + (m.monto || 0), 0);
    return { ...o, totalGastado: total, movimientos: gastos.length };
  });

  return { obras: resultado };
}

// ── SALARIOS ─────────────────────────────────────────────────
export async function salariosPeriodo(params) {
  let query = supabase
    .from('salarios')
    .select('*, empleados(nombre, cargo)')
    .order('created_at', { ascending: false });

  if (params.mes) {
    query = query.eq('periodo', params.mes);
  }

  const { data, error } = await query;
  if (error) throw new Error('Error al obtener salarios: ' + error.message);

  let lista = data || [];

  if (params.empleado) {
    lista = lista.filter(s =>
      s.empleados?.nombre?.toLowerCase().includes(params.empleado.toLowerCase())
    );
  }

  const totalNeto = lista.reduce((a, s) => a + (s.monto_neto || 0), 0);

  return { salarios: lista, totalNeto };
}

// ── AYUDA ─────────────────────────────────────────────────────
export function ayuda(rol) {
  const comandosAdmin = [
    '💰 Balance general / de una propiedad',
    '📊 Egresos e ingresos por período o propiedad',
    '👤 Reporte de inquilino (historial de pagos)',
    '🧾 Últimos N pagos de un inquilino',
    '📋 Estado de cuenta del mes de un inquilino',
    '📄 Contratos activos o próximos a vencer',
    '🏗️ Obras activas y gastos',
    '💼 Salarios de un período',
    '📈 Presupuestos',
    '🔧 Ajustes de balance',
    '🏠 Lista de propiedades',
    '👥 Lista de inquilinos',
  ];

  const comandosViewer = [
    '📊 Egresos e ingresos por período o propiedad',
    '👤 Reporte de inquilino (historial de pagos)',
    '🧾 Últimos N pagos de un inquilino',
    '📋 Estado de cuenta del mes de un inquilino',
    '📄 Contratos activos o próximos a vencer',
    '🏗️ Obras activas',
    '📈 Presupuestos',
    '🏠 Lista de propiedades',
    '👥 Lista de inquilinos',
  ];

  const comandos = rol === 'admin' ? comandosAdmin : comandosViewer;
  return { comandos, rol };
}
