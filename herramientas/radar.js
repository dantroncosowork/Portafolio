#!/usr/bin/env node
/**
 * Radar de Proyectos - Barredora de fin de sesión para Antigravity y Claude.
 * Detecta qué proyectos tuvieron actividad en las últimas 24 horas y qué capturas nuevas hay.
 */

'use strict';
const fs = require('fs');
const path = require('path');

const RAIZ_PORTAFOLIO = path.resolve(__dirname, '..');
const PROYECTOS_FILE = path.join(RAIZ_PORTAFOLIO, 'proyectos.json');
const CAPTURAR_FILE = path.join(__dirname, 'capturar.json');
const BANDEJA_DIR = 'C:/Users/dantr/Desktop/portfolio Apps';

// Mapeo de rutas conocidas de proyectos (puede ser string o array de directorios)
const RUTAS_CONOCIDAS = {
  'finance-os': 'C:/Users/dantr/Finance-OS',
  'trading-os': 'C:/Users/dantr/Trading-OS',
  'life-os': 'C:/Users/dantr/Life-OS',
  'tamagotchi': "C:/Users/dantr/Marcela's perril",
  'teleoperador': 'C:/Users/dantr/Teleoperador-practica',
  'buscador-empleo': 'C:/Users/dantr/Buscador de empleo',
  'trello-gemini': 'C:/Users/dantr/.gemini/antigravity/scratch/trello-idea-researcher',
  'agent-monitor': [
    'C:/Users/dantr/Agent-Monitor',
    'C:/Users/dantr/.gemini/config/sidecars/agent-monitor',
    'C:/Users/dantr/.gemini/config/plugins/agent-monitor'
  ],
  'portafolio': RAIZ_PORTAFOLIO
};

// Archivos o carpetas de estado/datos generados que NO cuentan como cambio de código del proyecto
const IGNORAR_POR_PROYECTO = {
  'portafolio': new Set(['capturas', 'logros.json']),
  'agent-monitor': new Set(['quota_state.json', 'alert_state.json', 'index.html', 'test_insert.py'])
};

const SCRATCH_DIR = 'C:/Users/dantr/.gemini/antigravity/scratch';

function obtenerModificadosRecientes(dirs, horas = 24, maxArchivos = 5, ignorarExtra = new Set()) {
  const listaDirs = Array.isArray(dirs) ? dirs : [dirs];
  const ahora = Date.now();
  const limite = ahora - (horas * 60 * 60 * 1000);
  const ignorar = new Set(['node_modules', '.git', '__pycache__', '.venv', 'dist', '.next', '.claude', ...ignorarExtra]);
  const resultados = [];
  const vistos = new Set();

  for (const dir of listaDirs) {
    if (!fs.existsSync(dir)) continue;
    function recorrer(actual, nivel = 0) {
      if (nivel > 4 || resultados.length >= 30) return;
      try {
        const items = fs.readdirSync(actual, { withFileTypes: true });
        for (const item of items) {
          if (ignorar.has(item.name)) continue;
          const rutaCompleta = path.join(actual, item.name);
          if (item.isDirectory()) {
            recorrer(rutaCompleta, nivel + 1);
          } else if (item.isFile()) {
            const stats = fs.statSync(rutaCompleta);
            if (stats.mtimeMs >= limite) {
              const rel = path.relative(dir, rutaCompleta);
              if (!vistos.has(rel)) {
                vistos.add(rel);
                resultados.push({
                  archivo: rel,
                  mtime: stats.mtime
                });
              }
            }
          }
        }
      } catch (e) {}
    }
    recorrer(dir);
  }
  resultados.sort((a, b) => b.mtime - a.mtime);
  return resultados.slice(0, maxArchivos);
}

function escanearBandejaCapturas(horas = 24) {
  if (!fs.existsSync(BANDEJA_DIR)) return [];
  const ahora = Date.now();
  const limite = ahora - (horas * 60 * 60 * 1000);
  try {
    return fs.readdirSync(BANDEJA_DIR)
      .filter(f => f.toLowerCase().endsWith('.png') || f.toLowerCase().endsWith('.jpg'))
      .map(f => {
        const p = path.join(BANDEJA_DIR, f);
        const stats = fs.statSync(p);
        return { archivo: f, mtime: stats.mtime, ruta: p };
      })
      .filter(f => f.mtime.getTime() >= limite)
      .sort((a, b) => b.mtime - a.mtime);
  } catch (e) {
    return [];
  }
}

function main() {
  const args = process.argv.slice(2);
  const horas = 24;

  let catalogo = { proyectos: [] };
  if (fs.existsSync(PROYECTOS_FILE)) {
    try {
      catalogo = JSON.parse(fs.readFileSync(PROYECTOS_FILE, 'utf8'));
    } catch (e) {}
  }

  const mapaProyectos = new Map();
  (catalogo.proyectos || []).forEach(p => mapaProyectos.set(p.id, p));

  const proyectosActivos = [];

  // 1. Escanear proyectos conocidos
  for (const [id, dir] of Object.entries(RUTAS_CONOCIDAS)) {
    const ignorarExtra = IGNORAR_POR_PROYECTO[id] || new Set();
    const modificados = obtenerModificadosRecientes(dir, horas, 5, ignorarExtra);
    if (modificados.length > 0) {
      const dirPrincipal = Array.isArray(dir) ? dir[0] : dir;
      const p = mapaProyectos.get(id) || { id, nombre: id, tipo: 'app' };
      const entrada = {
        id,
        nombre: p.nombre,
        tipo: p.tipo,
        directorio: dirPrincipal,
        archivos: modificados.map(m => m.archivo),
        ultimaModificacion: modificados[0].mtime
      };
      const estadoPath = path.join(dirPrincipal, 'auto_dev', 'estado.json');
      if (fs.existsSync(estadoPath)) {
        try {
          const est = JSON.parse(fs.readFileSync(estadoPath, 'utf8'));
          entrada.ultimoAvance = {
            dia: est.dia,
            version: est.version,
            ultimaMejora: est.ultima_mejora,
            totalTests: est.total_tests
          };
        } catch (e) {}
      }
      const ultimoLogroDir = path.join(dirPrincipal, 'auto_dev', 'capturas', 'ultimo_logro');
      if (fs.existsSync(ultimoLogroDir)) {
        try {
          const imgs = fs.readdirSync(ultimoLogroDir).filter(f => /\.png$/i.test(f)).sort();
          if (imgs.length > 0) {
            entrada.capturasEspecificas = {
              carpeta: ultimoLogroDir.replace(/\\/g, '/'),
              archivos: imgs
            };
          }
        } catch (e) {}
      }
      proyectosActivos.push(entrada);
    }
  }

  // 2. Escanear scratch adicional de Antigravity
  if (fs.existsSync(SCRATCH_DIR)) {
    try {
      const subdirs = fs.readdirSync(SCRATCH_DIR, { withFileTypes: true });
      for (const sub of subdirs) {
        if (!sub.isDirectory()) continue;
        const dir = path.join(SCRATCH_DIR, sub.name);
        if (Object.values(RUTAS_CONOCIDAS).includes(dir)) continue; // ya escaneado
        const modificados = obtenerModificadosRecientes(dir, horas);
        if (modificados.length > 0) {
          proyectosActivos.push({
            id: sub.name,
            nombre: sub.name,
            tipo: 'prototipo',
            directorio: dir,
            archivos: modificados.map(m => m.archivo),
            ultimaModificacion: modificados[0].mtime
          });
        }
      }
    } catch (e) {}
  }

  // 3. Capturas recientes en bandeja
  const capturas = escanearBandejaCapturas(horas);

  const reporte = {
    fecha: new Date().toISOString(),
    proyectosActivos,
    capturasEnBandeja: capturas.map(c => c.archivo)
  };

  if (args.includes('--json')) {
    console.log(JSON.stringify(reporte, null, 2));
    return;
  }

  // Formato legible
  console.log('\n📡 [Radar de Proyectos] Actividad en las últimas 24h:');
  if (proyectosActivos.length === 0) {
    console.log('   (No se detectaron modificaciones de código recientes)');
  } else {
    proyectosActivos.forEach((p, idx) => {
      console.log(`\n ${idx + 1}. [${p.tipo.toUpperCase()}] ${p.nombre} (${p.id})`);
      console.log(`    Directorio: ${p.directorio}`);
      console.log(`    Archivos tocados: ${p.archivos.slice(0, 3).join(', ')}`);
      if (p.ultimoAvance) {
        console.log(`    Última mejora (Día ${p.ultimoAvance.dia}, v${p.ultimoAvance.version}): ${p.ultimoAvance.ultimaMejora}`);
      }
      if (p.capturasEspecificas) {
        console.log(`    Capturas listas de la función (${p.capturasEspecificas.archivos.length}): ${p.capturasEspecificas.archivos.join(', ')}`);
      }
    });
  }

  console.log(`\n📸 Capturas recientes en bandeja (${capturas.length}):`);
  capturas.slice(0, 4).forEach(c => console.log(`   - ${c.archivo}`));
  console.log('');
}

main();
