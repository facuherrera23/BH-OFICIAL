// Tests unitarios del módulo de ingesta de consultas de La Voz (puro).
// Corre con: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectarCodigoLavoz,
  detectarAdIdLavoz,
  LAVOZ_ANON_NAME,
  LAVOZ_CONTACT_LABEL,
} from '../../supabase/functions/_shared/lavoz-leads.ts';

test('detectarCodigoLavoz: encuentra el código interno de la propiedad', () => {
  assert.equal(detectarCodigoLavoz('Hola, vi el aviso DA-P0023, quiero info'), 'DA-P0023');
  assert.equal(detectarCodigoLavoz('ref: da-p0007'), 'DA-P0007');
});

test('detectarCodigoLavoz: no inventa códigos cuando no hay', () => {
  assert.equal(detectarCodigoLavoz('Hola, cuánto sale?'), null);
  assert.equal(detectarCodigoLavoz(''), null);
  assert.equal(detectarCodigoLavoz(null), null);
});

test('detectarAdIdLavoz: encuentra el id del aviso en el link real', () => {
  assert.equal(
    detectarAdIdLavoz('https://clasificados.lavoz.com.ar/avisos/inmuebles/casa/5676473/casa-en-nueva-cordoba'),
    '5676473',
  );
});

test('detectarAdIdLavoz: acepta el id escrito a mano', () => {
  assert.equal(detectarAdIdLavoz('Me refiero al aviso 5676473'), '5676473');
  assert.equal(detectarAdIdLavoz('n° 5676473'), '5676473');
  assert.equal(detectarAdIdLavoz('avisos #5676473'), '5676473');
});

test('detectarAdIdLavoz: no confunde otros números con el id del aviso', () => {
  assert.equal(detectarAdIdLavoz('mi celular es 3516379651'), null);
  assert.equal(detectarAdIdLavoz('precio 115000'), null);
  assert.equal(detectarAdIdLavoz(null), null);
});

test('constantes del módulo: el origen y el rótulo son estables', () => {
  assert.equal(LAVOZ_CONTACT_LABEL, 'Consulta de La Voz');
  assert.ok(LAVOZ_ANON_NAME.startsWith('Consulta La Voz'));
});
