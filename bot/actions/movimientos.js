// bot/actions/movimientos.js

import { supabase } from '../index.js';

// ── HELPER: construir rango de fechas ─────────────────────────
function buildDateRange(params) {
  let desde = params.desde || null;
  let hasta = params.hasta || null;

  // Si viene mes (YYYY-MM), convertir a rango del mes
  if (params.mes && !desde && !hasta) {
    const [y, m] = params.mes.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    desde = `${params.mes}-01`;
    hasta = `${params.mes}-${String(lastDay).padStart(2, '0')}`;
  }

  // Si viene año
  if (params.anio && !desde && !hasta) {
    desde = `${params.anio}-01-01`;
    hasta = `${params.anio}-12-31`;
  }

  // Default: mes actual
  if (!desde && !hasta) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
    desde = `${y}-${m}-01`;
    hasta = `${y}-${m}-${String(lastDay).padStart(2, '0')}`;
  }

  return { desde, hasta };
}

// ── HELPER: buscar propiedad por nombre ───────────────────────
async function findProp(nombre) {
  if (!nombre) return null;
  const { data } = await supabase
    .from('propiedades')
    .select('id, nombre')
    .ilike('nombre', `%${nombre}%`)
    .limit(1);
  return data?.[0] || null;
}

// ── EGRESOS ───────────────────────────────────────────────────
export async function egresosPeriodo(params) {
  const { desde, hasta } = buildDateRange(params);
  const prop = await findProp(params.propiedad);

  let query = supabase
    .from('movimientos')
    .select('id, fecha, categoria, descripcion, monto, propiedad_id, propiedades(nombre)')
    .eq('tipo', 'egreso')
    .gte('fecha', desde)
    .lte('fecha', hasta)
    .order('fecha', { ascending: false });

  if (prop) query = query.eq('propiedad_id', prop.id);
  if (params.categoria) query = query.ilike('categoria', `%${params.categoria}%`);

  const { data, error } = await query;
  if (error) throw new Error('Error al obtener egresos: ' + error.message);

  const movs = data || [];
  const total = movs.reduce((a, m) => a + (m.monto || 0), 0);

  // Agrupar por categoría
  const porCategoria = {};
  movs.forEach(m => {
    const k = m.categoria || 'Sin categoría';
    porCategoria[k] = (porCategoria[k] || 0) + (m.monto || 0);
  });

  return {
    movimientos: movs,
    total,
    porCategoria,
    desde,
    hasta,
    propiedad: prop?.nombre || 'Todas',
    cantidad: movs.length,
  };
}

// ── INGRESOS ──────────────────────────────────────────────────
export async function ingresosPeriodo(params) {
  const { desde, hasta } = buildDateRange(params);
  const prop = await findProp(params.propiedad);

  let query = supabase
    .from('movimientos')
    .select('id, fecha, categoria, descripcion, monto, propiedad_id, recibo_data, propiedades(nombre)')
    .eq('tipo', 'ingreso')
    .gte('fecha', desde)
    .lte('fecha', hasta)
    .order('fecha', { ascending: false });

  if (prop) query = query.eq('propiedad_id', prop.id);
  if (params.categoria) query = query.ilike('categoria', `%${params.categoria}%`);

  const { data, error } = await query;
  if (error) throw new Error('Error al obtener ingresos: ' + error.message);

  const movs = data || [];
  const total = movs.reduce((a, m) => a + (m.monto || 0), 0);

  const porCategoria = {};
  movs.forEach(m => {
    const k = m.categoria || 'Sin categoría';
    porCategoria[k] = (porCategoria[k] || 0) + (m.monto || 0);
  });

  return {
    movimientos: movs,
    total,
    porCategoria,
    desde,
    hasta,
    propiedad: prop?.nombre || 'Todas',
    cantidad: movs.length,
  };
}

// ── RESUMEN DE PERÍODO ────────────────────────────────────────
export async function resumenPeriodo(params) {
  const { desde, hasta } = buildDateRange(params);
  const prop = await findProp(params.propiedad);

  let query = supabase
    .from('movimientos')
    .select('tipo, monto, categoria')
    .gte('fecha', desde)
    .lte('fecha', hasta);

  if (prop) query = query.eq('propiedad_id', prop.id);

  const { data, error } = await query;
  if (error) throw new Error('Error al obtener movimientos: ' + error.message);

  const movs = data || [];
  const ingresos = movs.filter(m => m.tipo === 'ingreso').reduce((a, m) => a + (m.monto || 0), 0);
  const egresos  = movs.filter(m => m.tipo === 'egreso').reduce((a, m) => a + (m.monto || 0), 0);

  return {
    ingresos,
    egresos,
    resultado: ingresos - egresos,
    desde,
    hasta,
    propiedad: prop?.nombre || 'Todas',
    totalMovimientos: movs.length,
  };
}

// ── REPORTE PROPIEDAD ─────────────────────────────────────────
export async function reportePropiedad(params) {
  const prop = await findProp(params.propiedad);
  if (!prop) {
    return { error: `No encontré la propiedad "${params.propiedad}".` };
  }

  const { desde, hasta } = buildDateRange(params);

  const { data: movs } = await supabase
    .from('movimientos')
    .select('tipo, monto, categoria, fecha, descripcion')
    .eq('propiedad_id', prop.id)
    .gte('fecha', desde)
    .lte('fecha', hasta)
    .order('fecha', { ascending: false });

  const arr = movs || [];
  const ingresos = arr.filter(m => m.tipo === 'ingreso').reduce((a, m) => a + (m.monto || 0), 0);
  const egresos  = arr.filter(m => m.tipo === 'egreso').reduce((a, m) => a + (m.monto || 0), 0);

  const catI = {}, catE = {};
  arr.forEach(m => {
    if (m.tipo === 'ingreso') catI[m.categoria || 'Sin cat'] = (catI[m.categoria || 'Sin cat'] || 0) + m.monto;
    else                      catE[m.categoria || 'Sin cat'] = (catE[m.categoria || 'Sin cat'] || 0) + m.monto;
  });

  // Contratos activos de esta propiedad
  const { data: amps } = await supabase
    .from('ambientes')
    .select('id, nombre')
    .eq('propiedad_id', prop.id);

  const ampIds = (amps || []).map(a => a.id);
  let contratos = [];
  if (ampIds.length) {
    const { data: conts } = await supabase
      .from('contratos')
      .select('*, ambientes(nombre)')
      .in('ambiente_id', ampIds)
      .eq('estado', 'activo');
    contratos = conts || [];
  }

  return {
    propiedad: prop.nombre,
    desde,
    hasta,
    ingresos,
    egresos,
    resultado: ingresos - egresos,
    categorias_ingreso: catI,
    categorias_egreso: catE,
    contratos_activos: contratos.length,
    movimientos_recientes: arr.slice(0, 5),
  };
}
