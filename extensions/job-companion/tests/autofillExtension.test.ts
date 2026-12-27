/**
 * @vitest-environment happy-dom
 * Tests the browser-extension autofill routine (../fill.js).
 * It's the extension's core and can't be exercised in a headless preview.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { fillFormFromVault } from '../fill.js';

const vault = {
  fullName: 'Sam Rivera',
  email: 's@example.com',
  phone: '+1 555 0100',
  location: 'Remote',
  linkedinUrl: 'https://linkedin.com/in/sam',
  githubUrl: 'https://github.com/sam',
  portfolioUrl: 'https://sam.dev',
  salaryExpectation: '$150k',
  address: '1 Main St',
};

function applicationForm(fields: string): string {
  return `<form aria-label="Job application"><input type="file" name="resume" aria-label="Resume">${fields}</form>`;
}

describe('fillFormFromVault', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('uses LinkedIn sibling choice text and preserves an existing radio answer', async () => {
    const original = window.location.href;
    window.happyDOM.setURL('https://www.linkedin.com/jobs/view/123');
    try {
      document.body.innerHTML = applicationForm(`<div role="radiogroup">
        <div><div><input type="radio" id="yes" name="sponsor" aria-label="Do you require sponsorship?"><label for="yes"></label></div><div><p>Yes</p></div></div>
        <div><div><input type="radio" id="no" name="sponsor" aria-label="Do you require sponsorship?"><label for="no"></label></div><div><p>No</p></div></div>
      </div>`);
      const no = document.getElementById('no') as HTMLInputElement;
      const yes = document.getElementById('yes') as HTMLInputElement;
      await fillFormFromVault({ ...vault, needsSponsorship: false });
      expect(no.checked).toBe(true);
      expect(yes.checked).toBe(false);
      await fillFormFromVault({ ...vault, needsSponsorship: true });
      expect(no.checked).toBe(true);
      expect(yes.checked).toBe(false);
    } finally {
      window.happyDOM.setURL(original);
    }
  });

  it('fills matching empty fields, splits the name, and never touches sensitive/prefilled inputs', async () => {
    document.body.innerHTML =
      applicationForm(`
      <label>Email <input name="email" type="email"></label>
      <label>Phone <input name="phone"></label>
      <label for="fn">First name</label><input id="fn">
      <label for="ln">Last name</label><input id="ln">
      <input placeholder="LinkedIn URL">
      <input aria-label="GitHub profile">
      <input name="website">
      <input name="prefilled" value="keep me">
    `) + '<input name="password" type="password">';
    const count = await fillFormFromVault(vault);
    const byName = (n: string) => document.querySelector<HTMLInputElement>(`[name="${n}"]`)!;

    expect(byName('email').value).toBe('s@example.com');
    expect(byName('phone').value).toBe('+1 555 0100');
    expect((document.getElementById('fn') as HTMLInputElement).value).toBe('Sam');
    expect((document.getElementById('ln') as HTMLInputElement).value).toBe('Rivera');
    expect(document.querySelector<HTMLInputElement>('[placeholder="LinkedIn URL"]')!.value).toBe(
      'https://linkedin.com/in/sam',
    );
    expect(document.querySelector<HTMLInputElement>('[aria-label="GitHub profile"]')!.value).toBe(
      'https://github.com/sam',
    );
    expect(byName('website').value).toBe('https://sam.dev');

    // Security: passwords and already-filled fields are left alone.
    expect(byName('password').value).toBe('');
    expect(byName('prefilled').value).toBe('keep me');
    expect(count).toBe(7);
  });

  it('fires input/change events so React-controlled inputs update', async () => {
    document.body.innerHTML = applicationForm(`<input name="email" type="email">`);
    const el = document.querySelector<HTMLInputElement>('[name="email"]')!;
    let events = 0;
    el.addEventListener('input', () => (events += 1));
    el.addEventListener('change', () => (events += 1));
    await fillFormFromVault(vault);
    expect(events).toBe(2);
  });

  it('does nothing when the vault has no matching data', async () => {
    document.body.innerHTML = applicationForm(`<input name="favorite_color">`);
    expect(await fillFormFromVault({})).toBe(0);
  });

  it('uses exact Greenhouse field ids when on a Greenhouse page', async () => {
    // Deliberately unlabelled — only the ATS-specific map can resolve these.
    document.body.innerHTML = applicationForm(`
      <input id="first_name">
      <input id="last_name">
      <input id="email">
      <input id="phone">
    `);
    const count = await fillFormFromVault(vault, 'https://boards.greenhouse.io/acme/jobs/1');
    expect((document.getElementById('first_name') as HTMLInputElement).value).toBe('Sam');
    expect((document.getElementById('last_name') as HTMLInputElement).value).toBe('Rivera');
    expect((document.getElementById('email') as HTMLInputElement).value).toBe('s@example.com');
    expect((document.getElementById('phone') as HTMLInputElement).value).toBe('+1 555 0100');
    expect(count).toBe(4);
  });

  it('uses Lever’s bracketed url field names', async () => {
    document.body.innerHTML = applicationForm(`
      <input name="name">
      <input name="urls[LinkedIn]">
      <input name="urls[GitHub]">
    `);
    const count = await fillFormFromVault(vault, 'https://jobs.lever.co/acme/abc');
    expect(document.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('Sam Rivera');
    expect(document.querySelector<HTMLInputElement>('[name="urls[LinkedIn]"]')!.value).toBe(
      'https://linkedin.com/in/sam',
    );
    expect(document.querySelector<HTMLInputElement>('[name="urls[GitHub]"]')!.value).toBe(
      'https://github.com/sam',
    );
    expect(count).toBe(3);
  });

  it('uses Workday data-automation-id hooks', async () => {
    document.body.innerHTML = applicationForm(`
      <input data-automation-id="legalNameSection_firstName">
      <input data-automation-id="email">
    `);
    const count = await fillFormFromVault(vault, 'https://acme.wd1.myworkdayjobs.com/careers/job/x');
    expect(
      document.querySelector<HTMLInputElement>('[data-automation-id="legalNameSection_firstName"]')!
        .value,
    ).toBe('Sam');
    expect(document.querySelector<HTMLInputElement>('[data-automation-id="email"]')!.value).toBe(
      's@example.com',
    );
    expect(count).toBe(2);
  });

  it('never types PII into a search box', async () => {
    document.body.innerHTML = applicationForm(
      `<input type="search" name="site-search" placeholder="Search jobs by name">`,
    );
    expect(await fillFormFromVault(vault)).toBe(0);
    expect(document.querySelector<HTMLInputElement>('[name="site-search"]')!.value).toBe('');
  });

  it('skips hidden fields (spam honeypots / collapsed panels)', async () => {
    document.body.innerHTML = applicationForm(`
      <input name="email" type="email" style="display:none">
      <input name="phone" style="visibility:hidden">
      <input name="full_name" hidden>
    `);
    expect(await fillFormFromVault(vault)).toBe(0);
    expect(document.querySelector<HTMLInputElement>('[name="email"]')!.value).toBe('');
    expect(document.querySelector<HTMLInputElement>('[name="phone"]')!.value).toBe('');
  });

  it('skips off-screen and zero-size honeypots that are taken out of the tab order', async () => {
    document.body.innerHTML = applicationForm(`
      <input name="email" type="email" tabindex="-1" style="position:absolute;left:-10000px">
      <div style="height:0;overflow:hidden"><input name="full_name" tabindex="-1"></div>
      <label>Phone <input name="phone"></label>
    `);
    const placeAt = (el: HTMLElement, left: number) => {
      el.getBoundingClientRect = () => new DOMRect(left, 10, 200, 30);
    };
    const phone = document.querySelector<HTMLInputElement>('[name="phone"]')!;
    placeAt(phone, 10);
    const trap = document.querySelector<HTMLInputElement>('[name="email"]')!;
    placeAt(trap, -10000);
    expect(await fillFormFromVault(vault)).toBe(1);
    expect(trap.value).toBe('');
    expect(document.querySelector<HTMLInputElement>('[name="full_name"]')!.value).toBe('');
    expect(phone.value).toBe('+1 555 0100');
  });

  it('skips fields hidden by an ancestor, including inert and aria-hidden panels', async () => {
    document.body.innerHTML = applicationForm(`
      <div style="display:none"><input name="email" type="email"></div>
      <section aria-hidden="true"><input name="phone"></section>
      <div inert><input name="full_name"></div>
      <div style="opacity:0"><input name="address"></div>
    `);
    expect(await fillFormFromVault(vault)).toBe(0);
    for (const input of document.querySelectorAll<HTMLInputElement>('input')) {
      expect(input.value).toBe('');
    }
  });

  it('fills a visible ATS control when a hidden template duplicated its selector', async () => {
    document.body.innerHTML = applicationForm(`
      <div style="display:none"><input id="email" type="email"></div>
      <input id="email" type="email">
    `);
    expect(await fillFormFromVault(vault, 'https://boards.greenhouse.io/acme/jobs/1')).toBe(1);
    const fields = document.querySelectorAll<HTMLInputElement>('#email');
    expect(fields[0].value).toBe('');
    expect(fields[1].value).toBe('s@example.com');
  });

  it('does not put the applicant’s name in someone else’s "name" field', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="s">School Name</label><input id="s">
      <label for="c">Company Name</label><input id="c">
      <label for="r">Reference Name</label><input id="r">
      <label for="me">Full Name</label><input id="me">
    `);
    const count = await fillFormFromVault(vault);
    expect((document.getElementById('s') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('c') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('r') as HTMLInputElement).value).toBe('');
    // ...but the applicant's own field still gets filled.
    expect((document.getElementById('me') as HTMLInputElement).value).toBe('Sam Rivera');
    expect(count).toBe(1);
  });

  it("never answers one company or technology question with another one's saved answer", async () => {
    document.body.innerHTML = applicationForm(`
      <label for="why">Why do you want to work at Globex?</label><textarea id="why"></textarea>
      <label for="vue">Years of experience with Vue</label><input id="vue">
      <label for="job">Why do you really want this engineering job?</label><textarea id="job"></textarea>
    `);
    await fillFormFromVault({
      ...vault,
      answers: [
        { question: 'Why do you want to work at Acme?', answer: 'I love Acme rockets.' },
        { question: 'Years of experience with React', answer: '7' },
        { question: 'Why do you want this engineering job?', answer: 'I build tools.' },
      ],
    });
    expect((document.getElementById('why') as HTMLTextAreaElement).value).toBe('');
    expect((document.getElementById('vue') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('job') as HTMLTextAreaElement).value).toBe('I build tools.');
  });

  it('still answers a reordered question that only drops filler words', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="py">How many years of Python experience do you have?</label><input id="py">
      <label for="k8s">Do you have Kubernetes experience?</label><input id="k8s">
    `);
    await fillFormFromVault({
      ...vault,
      answers: [
        { question: 'How many years of experience do you have with Python?', answer: '6' },
        { question: 'Do you have experience with Kubernetes?', answer: 'Yes, 4 years' },
      ],
    });
    expect((document.getElementById('py') as HTMLInputElement).value).toBe('6');
    expect((document.getElementById('k8s') as HTMLInputElement).value).toBe('Yes, 4 years');
  });

  it('fills preferred contact fields and phone fields that only mention an extension', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="pe">Preferred Email Address</label><input id="pe" type="email">
      <label for="pp">Preferred Phone Number</label><input id="pp" type="tel">
      <label for="ph">Phone number (include ext. if any)</label><input id="ph">
      <label for="mp">Mobile phone</label><input id="mp" placeholder="555-555-5555 ext 12">
      <label for="ext">Extension</label><input id="ext">
      <input id="pext" name="phone_ext" aria-label="Ext.">
    `);
    await fillFormFromVault(vault);
    const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    expect(value('pe')).toBe(vault.email);
    expect(value('pp')).toBe(vault.phone);
    expect(value('ph')).toBe(vault.phone);
    expect(value('mp')).toBe(vault.phone);
    expect(value('ext')).toBe('');
    expect(value('pext')).toBe('');
  });

  it('keeps the full name and phone out of middle-name, referrer and extension fields', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="mn">Middle Name</label><input id="mn">
      <label for="rn">Referrer name</label><input id="rn">
      <label for="rb">Referred by</label><input id="rb">
      <label for="re">Referrer email</label><input id="re" type="email">
      <label for="px">Phone Extension</label><input id="px">
      <label for="sp">Do you own a smartphone?</label><input id="sp">
      <label for="me">Full Name</label><input id="me">
      <label for="ph">Phone</label><input id="ph" type="tel">
    `);
    expect(await fillFormFromVault(vault)).toBe(2);
    for (const id of ['mn', 'rn', 'rb', 're', 'px', 'sp']) {
      expect((document.getElementById(id) as HTMLInputElement).value).toBe('');
    }
    expect((document.getElementById('me') as HTMLInputElement).value).toBe('Sam Rivera');
    expect((document.getElementById('ph') as HTMLInputElement).value).toBe('+1 555 0100');
  });

  it('does not leak applicant contact details into third-party fields', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="re">Reference email</label><input id="re" type="email">
      <label for="rp">Recruiter phone</label><input id="rp" type="tel">
      <label for="ef">Emergency contact first name</label><input id="ef">
      <label for="me">Your email</label><input id="me" type="email">
    `);
    expect(await fillFormFromVault(vault)).toBe(1);
    expect((document.getElementById('re') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('rp') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('ef') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('me') as HTMLInputElement).value).toBe('s@example.com');
  });

  it('leaves signatures and third-party links, locations, and pay blank', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="signature">Signature (full name)</label><input id="signature" name="full_name">
      <label for="spouse">Spouse LinkedIn</label><input id="spouse">
      <label for="reference">Reference location</label><input id="reference">
      <label for="manager">Manager desired salary</label><input id="manager">
      <label for="own-link">Your LinkedIn</label><input id="own-link">
      <label for="own-city">Your city</label><input id="own-city">
    `);
    expect(await fillFormFromVault(vault)).toBe(2);
    for (const id of ['signature', 'spouse', 'reference', 'manager']) {
      expect((document.getElementById(id) as HTMLInputElement).value).toBe('');
    }
    expect((document.getElementById('own-link') as HTMLInputElement).value).toBe(vault.linkedinUrl);
    expect((document.getElementById('own-city') as HTMLInputElement).value).toBe(vault.location);
  });

  it('guards ATS selectors and custom rules against signing or filling another person’s identity', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="first_name">Reference first name</label><input id="first_name">
      <label for="email">Manager email</label><input id="email" type="email">
      <label for="signed_name">Signature (full name)</label><input id="signed_name">
      <label for="last_name">Your last name</label><input id="last_name">
    `);
    const count = await fillFormFromVault(
      {
        ...vault,
        customFieldRules: [{ selector: '#signed_name', role: 'fullName', strategy: 'text' }],
      },
      'https://boards.greenhouse.io/acme/jobs/1',
    );
    expect(count).toBe(1);
    for (const id of ['first_name', 'email', 'signed_name']) {
      expect((document.getElementById(id) as HTMLInputElement).value).toBe('');
    }
    expect((document.getElementById('last_name') as HTMLInputElement).value).toBe('Rivera');
  });

  it('does not answer another person’s eligibility from the applicant’s profile', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="spouse">Does your spouse require visa sponsorship?</label>
      <select id="spouse"><option value="">Choose</option><option value="yes">Yes</option><option value="no">No</option></select>
      <fieldset><legend>Does your dependent have work authorization?</legend>
        <label><input type="radio" name="dependent_auth" value="yes">Yes</label>
        <label><input type="radio" name="dependent_auth" value="no">No</label>
      </fieldset>
      <label for="own">Are you authorized to work?</label>
      <select id="own"><option value="">Choose</option><option value="yes">Yes</option><option value="no">No</option></select>
    `);
    const count = await fillFormFromVault({ ...vault, workAuthorized: true, needsSponsorship: false });
    expect(count).toBe(1);
    expect((document.getElementById('spouse') as HTMLSelectElement).value).toBe('');
    expect(document.querySelector<HTMLInputElement>('[name="dependent_auth"]:checked')).toBeNull();
    expect((document.getElementById('own') as HTMLSelectElement).value).toBe('yes');
  });

  it('keeps preference and current-pay fields blank while filling applicant facts', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="preferred">Preferred job location</label><input id="preferred">
      <label for="current">Current city</label><input id="current">
      <label for="old-pay">Current salary</label><input id="old-pay">
      <label for="new-pay">Expected salary</label><input id="new-pay">
    `);
    expect(await fillFormFromVault(vault)).toBe(2);
    expect((document.getElementById('preferred') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('current') as HTMLInputElement).value).toBe('Remote');
    expect((document.getElementById('old-pay') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('new-pay') as HTMLInputElement).value).toBe('$150k');
  });

  it('preserves prefilled choices and isolates reused radio names by form', async () => {
    document.body.innerHTML = `
      <section role="form" aria-label="Job application">
      <input type="file" name="resume" aria-label="Resume">
      <label for="auth">Are you authorized to work?</label>
      <select id="auth"><option>Select</option><option value="yes">Yes</option><option value="no" selected>No</option></select>
      <form id="work-auth">
        <fieldset><legend>Are you authorized to work?</legend>
          <label><input type="radio" name="answer" value="yes">Yes</label>
          <label><input type="radio" name="answer" value="no">No</label>
        </fieldset>
      </form>
      <form id="sponsorship">
        <fieldset><legend>Will you need visa sponsorship?</legend>
          <label><input type="radio" name="answer" value="yes">Yes</label>
          <label><input type="radio" name="answer" value="no">No</label>
        </fieldset>
      </form>
      </section>
    `;
    const authSelect = document.getElementById('auth') as HTMLSelectElement;
    authSelect.value = 'no';
    const count = await fillFormFromVault({ ...vault, workAuthorized: true, needsSponsorship: false });
    expect(count).toBe(2);
    expect(authSelect.value).toBe('no');
    expect(document.querySelector<HTMLInputElement>('#work-auth input[value="yes"]')!.checked).toBe(
      true,
    );
    expect(
      document.querySelector<HTMLInputElement>('#sponsorship input[value="no"]')!.checked,
    ).toBe(true);
  });

  it('leaves AI Apply screening fields for the server answer gate', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="email">Email</label><input id="email" type="email">
      <label for="preferred">Preferred first name</label><input id="preferred">
      <label for="salary">Desired salary</label><input id="salary">
      <label for="why">Why this role?</label><textarea id="why"></textarea>
      <label for="sponsor">Do you not require sponsorship?</label>
      <select id="sponsor"><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select>
    `);
    const count = await fillFormFromVault({
      ...vault,
      needsSponsorship: false,
      answers: [{ question: 'Why this role?', answer: 'I want this role.' }],
      aiApplyCoreOnly: true,
      aiApplyExpectedUrl: location.href,
    });
    expect(count).toBe(1);
    expect((document.getElementById('email') as HTMLInputElement).value).toBe(vault.email);
    for (const id of ['preferred', 'salary', 'why']) {
      expect((document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement).value).toBe(
        '',
      );
    }
    expect((document.getElementById('sponsor') as HTMLSelectElement).value).toBe('');
  });

  it('keeps AI Apply profile facts out of experience questions', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="email">Email address</label><input id="email" type="email">
      <label for="screen-email">Have you worked on email address validation?</label><textarea id="screen-email"></textarea>
      <label for="screen-phone">Describe your experience with phone support.</label><input id="screen-phone">
      <label for="screen-name">Have you built first name parsers?</label><input id="screen-name">
      <label for="screen-website">What website did you build?</label><input id="screen-website">
      <label for="screen-city">Which city data service did you build?</label><input id="screen-city">
      <label for="screen-address">Have you worked on mailing address validation?</label><input id="screen-address">
    `);
    const count = await fillFormFromVault({
      ...vault,
      aiApplyCoreOnly: true,
      aiApplyExpectedUrl: location.href,
    });
    expect(count).toBe(1);
    expect((document.getElementById('email') as HTMLInputElement).value).toBe(vault.email);
    for (const id of [
      'screen-email',
      'screen-phone',
      'screen-name',
      'screen-website',
      'screen-city',
      'screen-address',
    ]) {
      expect((document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement).value).toBe(
        '',
      );
    }
  });

  it('respects a human question even when an ATS map identifies the field as email', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="email">Have you worked on email address validation?</label><input id="email">
    `);
    const count = await fillFormFromVault(
      { ...vault, aiApplyCoreOnly: true, aiApplyExpectedUrl: location.href },
      'https://boards.greenhouse.io/acme/jobs/1',
    );
    expect(count).toBe(0);
    expect((document.getElementById('email') as HTMLInputElement).value).toBe('');
  });

  it('requires an exact saved answer for a reversed sponsorship question in manual autofill', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="sponsor">Do you not require sponsorship?</label>
      <select id="sponsor"><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select>
    `);
    const select = document.getElementById('sponsor') as HTMLSelectElement;
    const base = {
      ...vault,
      needsSponsorship: false,
      answers: [{ question: 'Do you require sponsorship?', answer: 'No' }],
    };
    expect(await fillFormFromVault(base)).toBe(0);
    expect(select.value).toBe('');
    expect(
      await fillFormFromVault({
        ...base,
        answers: [{ question: 'Do you not require sponsorship?', answer: 'Yes' }],
      }),
    ).toBe(1);
    expect(select.value).toBe('yes');
  });

  it('fills an email confirmation field during AI Apply', async () => {
    document.body.innerHTML = applicationForm(`
      <label for="email">Email</label><input id="email" type="email">
      <label for="again">Confirm your email address *</label><input id="again" type="email">
      <label for="retype">Re-enter email</label><input id="retype">
      <label for="why">Confirm how email campaigns are tested</label><input id="why">`);
    await fillFormFromVault({ ...vault, aiApplyCoreOnly: true, aiApplyExpectedUrl: location.href });
    const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    expect([value('email'), value('again'), value('retype'), value('why')]).toEqual([
      vault.email,
      vault.email,
      vault.email,
      '',
    ]);
  });

  it('answers a work question about a country only from the countries the person listed', async () => {
    const ask = async (question: string, facts: Record<string, unknown>) => {
      document.body.innerHTML = applicationForm(
        `<label for="q">${question}</label><select id="q"><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select>`,
      );
      await fillFormFromVault({ ...vault, ...facts });
      return (document.getElementById('q') as HTMLSelectElement).value;
    };
    const us = {
      location: 'Austin, TX',
      workAuthorized: true,
      needsSponsorship: false,
      willingToRelocate: true,
    };
    const both = { ...us, authorizedCountries: ['United States', 'Canada'] };
    const cases: [string, Record<string, unknown>, string][] = [
      ['Are you authorized to work in the United States?', us, 'yes'],
      ['Are you authorized to work in the US?', us, 'yes'],
      ['Are you legally authorized to work in Canada?', us, ''],
      ['Are you legally authorized to work in Canada?', both, 'yes'],
      ['Are you authorized to work in Germany?', both, ''],
      ['Are you authorized to work in Freedonia?', both, ''],
      ['Are you authorized to work in this country?', us, 'yes'],
      ['Will you now or in the future require visa sponsorship?', us, 'no'],
      ['Do you require sponsorship to work in Germany?', us, ''],
      ['Visa sponsorship *', us, 'no'],
      ['Relocation', us, 'yes'],
      ['Does your current employer sponsor events?', us, ''],
      ['Are you willing to relocate?', us, 'yes'],
      ['Do you need relocation assistance?', us, ''],
    ];
    const got = [];
    for (const [question, facts] of cases) got.push([question, await ask(question, facts)]);
    expect(got).toEqual(cases.map(([question, , answer]) => [question, answer]));
  });

  it('does not reuse the years saved for one skill, or in total, for another', async () => {
    const answers = [
      { question: 'How many years of professional experience do you have?', answer: '9' },
      { question: 'How many years of experience do you have with Python?', answer: '6' },
    ];
    const ask = async (question: string) => {
      document.body.innerHTML = applicationForm(
        `<label for="q">${question}</label><input id="q" placeholder="Type a number">`,
      );
      await fillFormFromVault({ ...vault, answers });
      return (document.getElementById('q') as HTMLInputElement).value;
    };
    expect(await ask('How many years of professional experience do you have with Kubernetes?')).toBe(
      '',
    );
    expect(await ask('How many years of Python experience do you have?')).toBe('6');
    expect(await ask('How many total years of professional experience do you have?')).toBe('9');
  });

  it('does not double-fill a field the ATS pass already handled', async () => {
    // #email matches both the Greenhouse map and the generic /e-?mail/ rule.
    document.body.innerHTML = applicationForm(
      `<label for="email">Email</label><input id="email" name="email">`,
    );
    const count = await fillFormFromVault(vault, 'https://boards.greenhouse.io/acme/jobs/1');
    expect(count).toBe(1);
    expect((document.getElementById('email') as HTMLInputElement).value).toBe('s@example.com');
  });

  it('anchors ATS map detection to hostname, fills unlabeled core fields, and narrows Indeed fullName', async () => {
    document.body.innerHTML = applicationForm(
      `<input id="fn" name="firstName">
       <input id="gh_only" name="job_application[first_name]">
       <input id="company_name" name="company_name">`,
    );
    const report: Record<string, unknown> = {};
    const count = await fillFormFromVault(
      { ...vault, aiApplyCoreOnly: true, aiApplyExpectedUrl: location.href },
      'https://evil.example/proxy/boards.greenhouse.io/acme/jobs/1',
      report,
    );
    expect(report.provider).toBeNull();
    expect((document.getElementById('fn') as HTMLInputElement).value).toBe('Sam');
    expect((document.getElementById('gh_only') as HTMLInputElement).value).toBe('');
    expect(count).toBe(1);

    document.body.innerHTML = applicationForm(
      `<input id="company_name" name="company_name"><input id="candidate_name" name="fullName">`,
    );
    await fillFormFromVault(vault, 'https://smartapply.indeed.com/beta/indeedapply/form');
    expect((document.getElementById('company_name') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('candidate_name') as HTMLInputElement).value).toBe(
      'Sam Rivera',
    );
  });
});
