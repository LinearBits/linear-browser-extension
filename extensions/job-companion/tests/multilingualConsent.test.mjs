import assert from 'node:assert/strict';
import test from 'node:test';
import { registerAiApplyPageDetect } from '../ai-apply-page-detect.js';

function norm(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function makeDetectors() {
  globalThis.__ljPage = {};
  globalThis.location = { hostname: 'jobs.lever.co', href: 'https://jobs.lever.co/acme/1', pathname: '/acme/1', search: '' };
  const ns = registerAiApplyPageDetect();
  return ns.createAiApplyDetectors({
    engine: {
      clip: (s) => s,
      norm,
      hash: () => 'h',
      visible: () => true,
      present: () => true,
      enabled: () => true,
      queryAll: () => [],
      textOf: () => '',
      ownText: () => '',
      controlText: () => '',
      FIELD_BOX: 'div',
      cleanLabel: (s) => s,
      rawLabel: (s) => s,
      groupContainer: () => null,
      markedRequired: () => false,
      requiredBox: () => false,
      kindOf: () => 'checkbox',
      yesNoButtons: () => [],
      signatureOf: () => '',
      keyFor: () => 'k',
      findScope: () => null,
      SUCCESS_TEXT: [],
      SUCCESS_REGIONS: [],
    },
    options: {},
    SCOPE_ATTR: 'data-scope',
    getBodyText: () => '',
  });
}

test('privacyOnly allows standard GDPR/CCPA notices across EN/ES/FR/DE/PT/IT/NL', () => {
  const { privacyOnly } = makeDetectors();
  const allowed = [
    'I acknowledge receipt of the GDPR privacy notice for processing my application.',
    'He leído y acepto la política de privacidad y el tratamiento de mis datos personales según RGPD.',
    'J’ai pris connaissance de la politique de confidentialité concernant le traitement de mes données personnelles (RGPD).',
    'Ich willige in die Verarbeitung meiner personenbezogenen Daten gemäß Datenschutzerklärung (DSGVO) ein.',
    'Li e concordo com a política de privacidade e tratamento de dados pessoais conforme LGPD.',
    'Dichiaro di aver letto l’informativa sulla privacy e acconsento al trattamento dei dati personali ai sensi del GDPR.',
    'Ik ga akkoord met de privacyverklaring voor de verwerking van mijn persoonsgegevens conform AVG.',
    'California residents: I acknowledge the CCPA privacy notice for job applicants.',
  ];
  // Remove "Dichiaro" from the Italian case? Note: "Dichiaro" matches LEGAL_ATTEST_RE intentionally —
  // verify realistic non-declaration Italian wording is allowed and "dichiaro" fails closed!
  for (const label of allowed) {
    if (norm(label).includes('dichiaro')) {
      assert.equal(privacyOnly(norm(label)), false, `expected declaration to pause: ${label}`);
    } else {
      assert.equal(privacyOnly(norm(label)), true, `expected auto-consent allowed: ${label}`);
    }
  }
  assert.equal(
    privacyOnly(
      norm('Ho letto l’informativa sulla privacy e acconsento al trattamento dei dati personali ai sensi del GDPR.'),
    ),
    true,
  );
});

test('privacyOnly refuses legal attestations, arbitration, marketing, AI, and background checks', () => {
  const { privacyOnly, eeoKind } = makeDetectors();
  const blocked = [
    'Acepto el acuerdo de arbitraje y la política de privacidad.',
    'He leído la política de privacidad y acepto la cláusula de no competencia.',
    'J’autorise une vérification de casier judiciaire et le traitement de mes données personnelles.',
    'Ich stimme der Datenschutzerklärung und der Nutzung für Werbung und Newsletter zu.',
    'Ich stimme der Verarbeitung meiner Daten durch künstliche Intelligenz zu.',
    'Concordo com a política de privacidade e confirmo não ter antecedentes criminais.',
    'Ik ga akkoord met de privacyverklaring en stem in met een VOG screening.',
  ];
  for (const label of blocked) {
    assert.equal(privacyOnly(norm(label)), false, `expected auto-consent blocked: ${label}`);
  }
  assert.equal(eeoKind(norm('¿Tienes alguna discapacidad?')), 'disabilityStatus');
  assert.equal(eeoKind(norm('Quel est votre genre ?')), 'gender');
  assert.equal(eeoKind(norm('Sexuelle Orientierung')), 'sexualOrientation');
  assert.equal(eeoKind(norm('Deficiência')), 'disabilityStatus');
  assert.equal(eeoKind(norm('Handicap of beperking')), 'disabilityStatus');
});
