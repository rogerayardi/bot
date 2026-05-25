// bot/executor.js
// Recibe la acción interpretada por Claude y ejecuta la consulta correspondiente.
// NUNCA ejecuta SQL libre. Solo acciones predefinidas con roles validados.

import { balanceGeneral, balancePropiedad, ajustesBalance } from './actions/balance.js';
import { egresosPeriodo, ingresosPeriodo, resumenPeriodo, reportePropiedad } from './actions/movimientos.js';
import { reporteInquilino, pagosInquilino, estadoCuentaInquilino, listaInquilinos } from './actions/inquilinos.js';
import {
  contratosActivos, contratosVencer, listaPropiedades,
  presupuestos, obrasActivas, salariosPeriodo, ayuda,
} from './actions/contratos.js';

// Mapa de acciones con sus roles permitidos
const ACCIONES = {
  balance_general:         { roles: ['admin'],           fn: (p)    => balanceGeneral() },
  balance_propiedad:       { roles: ['admin'],           fn: (p)    => balancePropiedad(p) },
  egresos_periodo:         { roles: ['admin','viewer'],  fn: (p)    => egresosPeriodo(p) },
  ingresos_periodo:        { roles: ['admin','viewer'],  fn: (p)    => ingresosPeriodo(p) },
  reporte_inquilino:       { roles: ['admin','viewer'],  fn: (p)    => reporteInquilino(p) },
  pagos_inquilino:         { roles: ['admin','viewer'],  fn: (p)    => pagosInquilino(p) },
  estado_cuenta_inquilino: { roles: ['admin','viewer'],  fn: (p)    => estadoCuentaInquilino(p) },
  contratos_activos:       { roles: ['admin','viewer'],  fn: (p)    => contratosActivos(p) },
  contratos_vencer:        { roles: ['admin','viewer'],  fn: (p)    => contratosVencer(p) },
  ajustes_balance:         { roles: ['admin'],           fn: (p)    => ajustesBalance(p) },
  reporte_propiedad:       { roles: ['admin','viewer'],  fn: (p)    => reportePropiedad(p) },
  resumen_periodo:         { roles: ['admin','viewer'],  fn: (p)    => resumenPeriodo(p) },
  lista_inquilinos:        { roles: ['admin','viewer'],  fn: (p)    => listaInquilinos(p) },
  lista_propiedades:       { roles: ['admin','viewer'],  fn: (p)    => listaPropiedades() },
  presupuestos:            { roles: ['admin','viewer'],  fn: (p)    => presupuestos(p) },
  salarios_periodo:        { roles: ['admin'],           fn: (p)    => salariosPeriodo(p) },
  obras_activas:           { roles: ['admin','viewer'],  fn: (p)    => obrasActivas(p) },
  ayuda:                   { roles: ['admin','viewer'],  fn: (p, r) => Promise.resolve(ayuda(r)) },
};

export async function ejecutarAccion(interpretacion, rol) {
  const { accion, parametros, permitido, razon_denegacion } = interpretacion;

  // 1. Si Claude ya determinó que no está permitido
  if (!permitido) {
    return {
      tipo: 'denegado',
      mensaje: razon_denegacion || 'No tenés permiso para ver esa información.',
    };
  }

  // 2. Verificar que la acción existe
  const def = ACCIONES[accion];
  if (!def) {
    return {
      tipo: 'error',
      mensaje: `Acción desconocida: "${accion}". Probá con /ayuda.`,
    };
  }

  // 3. Verificar rol (doble check del lado del servidor)
  if (!def.roles.includes(rol)) {
    return {
      tipo: 'denegado',
      mensaje: `Como ${rol === 'viewer' ? 'Visualizador' : rol} no tenés acceso a "${accion}".`,
    };
  }

  // 4. Ejecutar
  try {
    const datos = await def.fn(parametros || {}, rol);
    return { tipo: 'datos', accion, datos };
  } catch (err) {
    console.error(`Error ejecutando "${accion}":`, err.message);
    return {
      tipo: 'error',
      mensaje: 'Ocurrió un error al consultar los datos. Intentá de nuevo.',
    };
  }
}
