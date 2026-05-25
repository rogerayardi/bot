// bot/actions/balance.js

import { supabase } from '../index.js';

// ── BALANCE GENERAL ───────────────────────────────────────────
export async function balanceGeneral() {
  const { data: movs, error } = await supabase
    .from('movimientos')
    .select('tipo, monto, propiedad_id');

  if (error) throw new Error('Error al obtener movimientos: ' + error.message);

  const { data: props } = await supabase
    .from('propiedades')
    .select('id, nombre, color');

  const { data: ajustes } = await supabase
    .from('ajustes_balance')
    .select('*')
    .order('created_at', { ascending: false });

  // Calcular balance por propiedad con ajustes
  const resultado = (props || []).map(p => {
    const movsProp = (movs || []).filter(m => m.propiedad_id === p.id);
    const ing = movsProp.filter(m => m.tipo === 'ingreso').reduce((a, m) => a + (m.monto || 0), 0);
    const egr = movsProp.filter(m => m.tipo === 'egreso').reduce((a, m) => a + (m.monto || 0), 0);

    // Aplicar ajuste más reciente si existe
    const ajusteProp = (ajustes || []).find(a => a.propiedad_id === p.id);
    let balance;
    if (ajusteProp) {
      const tsAjuste = ajusteProp.created_at;
      const movsPost = movsProp.filter(m => m.created_at && m.created_at > tsAjuste);
      const iPost = movsPost.filter(m => m.tipo === 'ingreso').reduce((a, m) => a + (m.monto || 0), 0);
      const ePost = movsPost.filter(m => m.tipo === 'egreso').reduce((a, m) => a + (m.monto || 0), 0);
      balance = (ajusteProp.balance_objetivo || 0) + iPost - ePost;
    } else {
      balance = ing - egr;
    }

    return { propiedad: p.nombre, ingresos: ing, egresos: egr, balance };
  });

  const totalBalance = resultado.reduce((a, r) => a + r.balance, 0);
  return { propiedades: resultado, totalBalance };
}

// ── BALANCE DE UNA PROPIEDAD ──────────────────────────────────
export async function balancePropiedad(params) {
  const { data: props } = await supabase
    .from('propiedades')
    .select('id, nombre, direccion')
    .ilike('nombre', `%${params.propiedad}%`);

  if (!props || !props.length) {
    return { error: `No encontré ninguna propiedad con el nombre "${params.propiedad}".` };
  }

  const prop = props[0];

  // Movimientos de la propiedad (con created_at para calcular ajuste)
  const { data: movs } = await supabase
    .from('movimientos')
    .select('tipo, monto, categoria, fecha, created_at')
    .eq('propiedad_id', prop.id)
    .order('fecha', { ascending: false });

  // Último ajuste
  const { data: ajustes } = await supabase
    .from('ajustes_balance')
    .select('*')
    .eq('propiedad_id', prop.id)
    .order('created_at', { ascending: false })
    .limit(1);

  const ajuste = ajustes?.[0] || null;
  const movsArr = movs || [];

  const ing = movsArr.filter(m => m.tipo === 'ingreso').reduce((a, m) => a + (m.monto || 0), 0);
  const egr = movsArr.filter(m => m.tipo === 'egreso').reduce((a, m) => a + (m.monto || 0), 0);

  let balance;
  if (ajuste) {
    const movsPost = movsArr.filter(m => m.created_at && m.created_at > ajuste.created_at);
    const iPost = movsPost.filter(m => m.tipo === 'ingreso').reduce((a, m) => a + (m.monto || 0), 0);
    const ePost = movsPost.filter(m => m.tipo === 'egreso').reduce((a, m) => a + (m.monto || 0), 0);
    balance = (ajuste.balance_objetivo || 0) + iPost - ePost;
  } else {
    balance = ing - egr;
  }

  return { propiedad: prop.nombre, ingresos: ing, egresos: egr, balance, ajuste };
}

// ── AJUSTES DE BALANCE ────────────────────────────────────────
export async function ajustesBalance(params) {
  let query = supabase
    .from('ajustes_balance')
    .select('*, propiedades(nombre)')
    .order('created_at', { ascending: false })
    .limit(20);

  if (params.propiedad) {
    // Primero buscar la propiedad
    const { data: props } = await supabase
      .from('propiedades')
      .select('id')
      .ilike('nombre', `%${params.propiedad}%`);

    if (props && props.length) {
      query = query.eq('propiedad_id', props[0].id);
    }
  }

  const { data, error } = await query;
  if (error) throw new Error('Error al obtener ajustes: ' + error.message);

  return { ajustes: data || [] };
}
