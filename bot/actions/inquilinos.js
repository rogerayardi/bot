// bot/actions/inquilinos.js

import { supabase } from '../index.js';

// ── HELPER: buscar inquilino por nombre ───────────────────────
async function findInquilino(nombre) {
  const { data } = await supabase
    .from('inquilinos')
    .select('id, nombre, documento, telefono, email, activo')
    .ilike('nombre', `%${nombre}%`)
    .limit(3);
  return data || [];
}

// ── REPORTE INQUILINO (últimos N meses) ───────────────────────
export async function reporteInquilino(params) {
  const meses = Math.min(params.meses || 3, 12);
  const inqs = await findInquilino(params.inquilino);

  if (!inqs.length) {
    return { error: `No encontré ningún inquilino con el nombre "${params.inquilino}".` };
  }
  const inq = inqs[0];

  // Calcular fecha de inicio (N meses atrás)
  const desde = new Date();
  desde.setMonth(desde.getMonth() - meses);
  const desdeStr = desde.toISOString().slice(0, 10);
  const hastaStr = new Date().toISOString().slice(0, 10);

  // Obtener contratos del inquilino
  const { data: ci } = await supabase
    .from('contrato_inquilinos')
    .select('contrato_id')
    .eq('inquilino_id', inq.id);

  const cids = (ci || []).map(x => x.contrato_id);

  // Movimientos del inquilino en el período
  const { data: allMovs } = await supabase
    .from('movimientos')
    .select('id, fecha, categoria, monto, recibo_data, descripcion')
    .eq('tipo', 'ingreso')
    .gte('fecha', desdeStr)
    .order('fecha', { ascending: false });

  // Filtrar por contrato_id o nombre del inquilino
  const pagos = (allMovs || []).filter(m => {
    if (m.recibo_data?.contrato_id && cids.includes(m.recibo_data.contrato_id)) return true;
    if (m.recibo_data?.inquilino?.toLowerCase().includes(inq.nombre.toLowerCase())) return true;
    return false;
  });

  const total = pagos.reduce((a, m) => a + (m.monto || 0), 0);

  // Contrato activo
  let contratoActivo = null;
  if (cids.length) {
    const { data: conts } = await supabase
      .from('contratos')
      .select('*, ambientes(nombre, propiedades(nombre))')
      .in('id', cids)
      .eq('estado', 'activo')
      .limit(1);
    contratoActivo = conts?.[0] || null;
  }

  return {
    inquilino: inq,
    contratoActivo,
    pagos,
    totalPagado: total,
    desde: desdeStr,
    hasta: hastaStr,
    meses,
  };
}

// ── ÚLTIMOS N PAGOS ───────────────────────────────────────────
export async function pagosInquilino(params) {
  const cantidad = Math.min(params.cantidad || 3, 10);
  const inqs = await findInquilino(params.inquilino);

  if (!inqs.length) {
    return { error: `No encontré ningún inquilino con el nombre "${params.inquilino}".` };
  }
  const inq = inqs[0];

  const { data: ci } = await supabase
    .from('contrato_inquilinos')
    .select('contrato_id')
    .eq('inquilino_id', inq.id);

  const cids = (ci || []).map(x => x.contrato_id);

  const { data: allMovs } = await supabase
    .from('movimientos')
    .select('id, fecha, categoria, monto, recibo_data, descripcion')
    .eq('tipo', 'ingreso')
    .order('fecha', { ascending: false })
    .limit(200);

  const pagos = (allMovs || [])
    .filter(m => {
      if (m.recibo_data?.contrato_id && cids.includes(m.recibo_data.contrato_id)) return true;
      if (m.recibo_data?.inquilino?.toLowerCase().includes(inq.nombre.toLowerCase())) return true;
      return false;
    })
    .slice(0, cantidad);

  return { inquilino: inq, pagos, cantidad };
}

// ── ESTADO DE CUENTA DEL MES ACTUAL ──────────────────────────
export async function estadoCuentaInquilino(params) {
  const inqs = await findInquilino(params.inquilino);

  if (!inqs.length) {
    return { error: `No encontré ningún inquilino con el nombre "${params.inquilino}".` };
  }
  const inq = inqs[0];

  const { data: ci } = await supabase
    .from('contrato_inquilinos')
    .select('contrato_id')
    .eq('inquilino_id', inq.id);

  const cids = (ci || []).map(x => x.contrato_id);

  // Contrato activo
  let contratoActivo = null;
  if (cids.length) {
    const { data: conts } = await supabase
      .from('contratos')
      .select('*, ambientes(nombre, propiedades(nombre))')
      .in('id', cids)
      .eq('estado', 'activo')
      .limit(1);
    contratoActivo = conts?.[0] || null;
  }

  const montoMes = contratoActivo
    ? (contratoActivo.monto_alquiler || 0) + (contratoActivo.monto_expensas || 0)
    : 0;

  // Pagos del mes actual
  const mesActual = new Date().toISOString().slice(0, 7);
  const { data: allMovs } = await supabase
    .from('movimientos')
    .select('id, fecha, categoria, monto, recibo_data')
    .eq('tipo', 'ingreso')
    .gte('fecha', mesActual + '-01')
    .order('fecha', { ascending: false });

  const pagosMes = (allMovs || []).filter(m => {
    if (m.recibo_data?.contrato_id && cids.includes(m.recibo_data.contrato_id)) return true;
    if (m.recibo_data?.inquilino?.toLowerCase().includes(inq.nombre.toLowerCase())) return true;
    return false;
  });

  const totalPagadoMes = pagosMes.reduce((a, m) => a + (m.monto || 0), 0);
  const saldo = Math.max(0, montoMes - totalPagadoMes);

  return {
    inquilino: inq,
    contratoActivo,
    montoMensual: montoMes,
    pagadoEsteMes: totalPagadoMes,
    saldo,
    alDia: saldo === 0 && montoMes > 0,
    pagosMes,
    mes: mesActual,
  };
}

// ── LISTA DE INQUILINOS ───────────────────────────────────────
export async function listaInquilinos(params) {
  let query = supabase
    .from('inquilinos')
    .select('id, nombre, documento, telefono, activo')
    .order('nombre');

  if (!params.incluir_bajas) {
    query = query.eq('activo', true);
  }

  const { data, error } = await query;
  if (error) throw new Error('Error al obtener inquilinos: ' + error.message);

  return { inquilinos: data || [], incluye_bajas: params.incluir_bajas };
}
