// Deterministic generator for the synthetic sample statement and customer list.
// Nothing here is real: names are random pairs from short lists, account numbers are invented, and every phone
// number starts 2540, a prefix no Kenyan number can have. The layout is synthetic and was not checked against
// any real export.

const FIRST = [
  'Wanjiru',
  'Otieno',
  'Achieng',
  'Kamau',
  'Njeri',
  'Mwangi',
  'Atieno',
  'Kiprop',
  'Chebet',
  'Omondi',
  'Wafula',
  'Nyambura',
  'Muthoni',
  'Kariuki',
  'Akinyi',
  'Mutua',
  'Naliaka',
  'Barasa',
  'Jepkoech',
  'Maina',
  'Auma',
  'Karanja',
  'Wambui',
  'Ouma',
  'Cheruiyot',
  'Nafula',
  'Kipchoge',
  'Anyango',
  'Gitau',
  'Zawadi',
];
const LAST = [
  'Odhiambo',
  'Kimani',
  'Mutiso',
  'Rotich',
  'Wekesa',
  'Githinji',
  'Ndungu',
  'Owino',
  'Langat',
  'Simiyu',
  'Kibet',
  'Waweru',
  'Onyango',
  'Macharia',
  'Koech',
  'Mbugua',
  'Ochieng',
  'Kirui',
  'Nyaga',
  'Opiyo',
  'Juma',
  'Salim',
  'Hassan',
  'Abdi',
  'Mohamed',
  'Ali',
  'Said',
  'Barasa',
  'Mwende',
  'Kerubo',
];
const PLANS = [150000, 250000, 350000, 500000, 750000];
const GARBAGE = [
  'rent',
  'payment',
  'hello',
  'Mama',
  'N/A',
  'bill',
  'internet',
  'wifi',
  'sent',
  'ok',
];

/** @param {number} seed */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const money = (cents) => `${Math.floor(cents / 100)}.${pad(cents % 100)}`;
const csvCell = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const csvLine = (cells) => cells.map(csvCell).join(',');

/**
 * @param {{ rows: number, accounts: number, seed: number, monthStart?: string, monthDays?: number }} opts
 */
export function generate({
  rows,
  accounts: accountCount,
  seed,
  monthStart = '2026-11-01',
  monthDays = 30,
}) {
  const rand = rng(seed);
  const int = (n) => Math.floor(rand() * n);
  const pick = (list) => list[int(list.length)];
  const chance = (p) => rand() < p;

  // ---- accounts and invoices
  const accounts = [];
  let no = 10000;
  for (let i = 0; i < accountCount; i++) {
    no += 1 + int(4);
    const phone = `2540${pad(int(100000000), 8)}`;
    accounts.push({
      accountNo: `BB${no}`,
      customer: `${pick(FIRST)} ${pick(LAST)}`,
      plan: pick(PLANS),
      phone,
      invoices: [],
    });
  }
  // Three pairs of accounts that normalise to the same text, so the matcher has real ambiguity to refuse.
  for (let k = 0; k < 3 && k * 2 + 1 < accounts.length; k++) {
    const a = accounts[k * 40];
    const b = accounts[k * 40 + 1];
    if (a && b) b.accountNo = `${a.accountNo.slice(0, 2)}-${a.accountNo.slice(2)}`;
  }
  const [y, m] = monthStart.split('-').map(Number);
  const prevMonth = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
  let inv = 5000;
  for (const a of accounts) {
    a.invoices.push({
      number: `INV-${++inv}`,
      cents: a.plan,
      due: `${prevMonth}-05`,
      month: 'prev',
    });
    a.invoices.push({
      number: `INV-${++inv}`,
      cents: a.plan,
      due: `${y}-${pad(m)}-05`,
      month: 'cur',
    });
    if (chance(0.06))
      a.invoices.push({
        number: `INV-${++inv}`,
        cents: 300000,
        due: `${y}-${pad(m)}-12`,
        month: 'setup',
      });
  }
  const accountsCsv =
    [
      csvLine(['Account No', 'Customer Name', 'Invoice No', 'Amount Due', 'Due Date']),
      ...accounts.flatMap((a) =>
        a.invoices.map((i) => csvLine([a.accountNo, a.customer, i.number, money(i.cents), i.due])),
      ),
    ].join('\r\n') + '\r\n';

  // ---- payments
  const truth = [];
  const lines = [];
  const used = new Set();
  const receipt = () => {
    for (;;) {
      const r =
        'ZT' +
        Array.from({ length: 8 }, () => '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[int(34)]).join('');
      if (!used.has(r)) {
        used.add(r);
        return r;
      }
    }
  };
  const when = () => {
    const d = 1 + int(monthDays);
    return `${y}-${pad(m)}-${pad(d)} ${pad(6 + int(15))}:${pad(int(60))}:${pad(int(60))}`;
  };
  const row = (r) => ({ ...r });
  const emit = (r, t) => {
    lines.push(r);
    truth.push(t);
  };
  const variants = (no) => {
    const digits = no.slice(2);
    const options = [
      no.toLowerCase(),
      `BB ${digits}`,
      `BB-${digits}`,
      `ACC ${no}`,
      `${no} `,
      `bb${digits}`,
      `A/C ${no}`,
      digits,
      ` ${no}`,
    ];
    return pick(options);
  };
  const slip = (no) => {
    const d = no.split('');
    const k = 2 + int(d.length - 2);
    const mode = int(4);
    if (mode === 0) d[k] = String((Number(d[k]) + 1 + int(8)) % 10);
    else if (mode === 1) d.splice(k, 1);
    else if (mode === 2) d.splice(k, 0, String(int(10)));
    else if (k + 1 < d.length) [d[k], d[k + 1]] = [d[k + 1], d[k]];
    return d.join('');
  };
  const known = new Set();
  const nPay = Math.round(rows * 0.94);
  for (let i = 0; i < nPay; i++) {
    const a = pick(accounts);
    const cur = a.invoices.find((x) => x.month === 'cur');
    const prev = a.invoices.find((x) => x.month === 'prev');
    const roll = rand();
    let amount = cur.cents;
    let intent = 'current';
    if (roll < 0.1) {
      amount = prev.cents;
      intent = 'previous';
    } else if (roll < 0.14) {
      amount = prev.cents + cur.cents;
      intent = 'both';
    } else if (roll < 0.17) {
      amount = Math.max(10000, cur.cents - 50000);
      intent = 'under';
    } else if (roll < 0.2) {
      amount = cur.cents + 100000;
      intent = 'over';
    }
    const s = rand();
    let account;
    let scenario;
    let phone = a.phone;
    let name = a.customer;
    if (s < 0.58) [account, scenario] = [a.accountNo, 'exact'];
    else if (s < 0.74) [account, scenario] = [variants(a.accountNo), 'normalised'];
    else if (s < 0.8) [account, scenario] = [slip(a.accountNo), 'fuzzy'];
    else if (s < 0.84) {
      [account, scenario] = ['', 'amount'];
      amount = cur.cents;
      intent = 'current';
    } else if (s < 0.87)
      [account, scenario] = [pick(GARBAGE), known.has(a.phone) ? 'phone' : 'phone-unknown'];
    else if (s < 0.89)
      [account, scenario] = [a.customer.split(' ').reverse().join(' ').toLowerCase(), 'name'];
    else {
      [account, scenario] = [
        pick([`BB${99000 + int(900)}`, `ZZ${int(9999)}`, 'DONATION', 'x']),
        'unknown',
      ];
      phone = `2540${pad(int(100000000), 8)}`;
      name = `${pick(FIRST)} ${pick(LAST)}`;
    }
    if (scenario === 'exact') known.add(a.phone);
    const rcpt = receipt();
    emit(
      {
        receipt: rcpt,
        time: when(),
        details: 'Pay Bill',
        status: 'Completed',
        paid: money(amount),
        out: '',
        account,
        name,
        phone,
      },
      { receipt: rcpt, scenario, accountNo: scenario === 'unknown' ? null : a.accountNo, intent },
    );
  }
  // one very long account string
  {
    const a = pick(accounts);
    const rcpt = receipt();
    emit(
      {
        receipt: rcpt,
        time: when(),
        details: 'Pay Bill',
        status: 'Completed',
        paid: money(a.plan),
        out: '',
        account: `${a.accountNo} ${'x'.repeat(300)}`,
        name: a.customer,
        phone: a.phone,
      },
      { receipt: rcpt, scenario: 'long', accountNo: a.accountNo, intent: 'current' },
    );
  }
  const rest = rows - lines.length;
  const nDup = Math.max(1, Math.round(rows * 0.01));
  const nRev = Math.max(1, Math.round(rows * 0.005));
  const nFail = Math.max(1, Math.round(rows * 0.014));
  const nOut = Math.max(1, Math.round(rows * 0.004));
  const nZero = Math.max(1, Math.round(rows * 0.002));
  for (let i = 0; i < nRev; i++) {
    const base =
      lines.filter((l) => truth[lines.indexOf(l)]?.scenario === 'exact' && !l.reversed)[int(50)] ??
      lines[0];
    base.reversed = true;
    const rcpt = receipt();
    const named = i % 5 !== 4;
    emit(
      {
        receipt: rcpt,
        time: base.time.replace(/ .*/, ' 23:50:00'),
        details: named ? `Reversal of transaction ${base.receipt}` : 'Reversal',
        status: 'Completed',
        paid: '',
        out: base.paid,
        account: base.account,
        name: base.name,
        phone: base.phone,
      },
      { receipt: rcpt, scenario: 'reversal', accountNo: null, intent: 'reversal' },
    );
  }
  for (let i = 0; i < nDup; i++) {
    const base = lines[int(Math.max(1, nPay))];
    emit(
      { ...row(base) },
      { receipt: base.receipt, scenario: 'duplicate', accountNo: null, intent: 'duplicate' },
    );
  }
  for (let i = 0; i < nFail; i++) {
    const a = pick(accounts);
    const rcpt = receipt();
    emit(
      {
        receipt: rcpt,
        time: when(),
        details: 'Pay Bill',
        status: 'Failed',
        paid: money(a.plan),
        out: '',
        account: a.accountNo,
        name: a.customer,
        phone: a.phone,
      },
      { receipt: rcpt, scenario: 'failed', accountNo: null, intent: 'failed' },
    );
  }
  for (let i = 0; i < nOut; i++) {
    const rcpt = receipt();
    emit(
      {
        receipt: rcpt,
        time: when(),
        details: i === 0 ? 'Settlement to business bank account' : 'Transaction charge',
        status: 'Completed',
        paid: '',
        out: i === 0 ? '250000.00' : '35.00',
        account: '',
        name: '',
        phone: '',
      },
      { receipt: rcpt, scenario: 'money-out', accountNo: null, intent: 'out' },
    );
  }
  for (let i = 0; i < nZero; i++) {
    const rcpt = receipt();
    emit(
      {
        receipt: rcpt,
        time: when(),
        details: 'Pay Bill',
        status: 'Completed',
        paid: '0.00',
        out: '',
        account: pick(accounts).accountNo,
        name: '',
        phone: '',
      },
      { receipt: rcpt, scenario: 'zero', accountNo: null, intent: 'zero' },
    );
  }
  // pad with ordinary exact payments so the file has the requested row count
  while (lines.length < rows) {
    const a = pick(accounts);
    const rcpt = receipt();
    emit(
      {
        receipt: rcpt,
        time: when(),
        details: 'Pay Bill',
        status: 'Completed',
        paid: money(a.invoices.find((x) => x.month === 'cur').cents),
        out: '',
        account: a.accountNo,
        name: a.customer,
        phone: a.phone,
      },
      { receipt: rcpt, scenario: 'exact', accountNo: a.accountNo, intent: 'current' },
    );
  }
  void rest;
  // order by time, keep the receipt tie-break stable, then write
  const order = lines
    .map((l, i) => i)
    .sort((p, q) =>
      lines[p].time < lines[q].time ? -1 : lines[p].time > lines[q].time ? 1 : p - q,
    );
  const statementCsv =
    [
      csvLine([
        'Receipt No.',
        'Completion Time',
        'Details',
        'Status',
        'Paid In',
        'Withdrawn',
        'Account Reference',
        'Payer Name',
        'Payer Phone',
      ]),
      ...order.map((i) => {
        const l = lines[i];
        return csvLine([
          l.receipt,
          l.time,
          l.details,
          l.status,
          l.paid,
          l.out,
          l.account,
          l.name,
          l.phone,
        ]);
      }),
    ].join('\r\n') + '\r\n';
  const orderedTruth = order.map((i) => truth[i]);
  return {
    statementCsv,
    accountsCsv,
    truth: orderedTruth,
    accounts: accounts.length,
    rows: lines.length,
  };
}
