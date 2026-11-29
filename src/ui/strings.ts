/** All the words the interface uses outside the matching rules. One module, so Kiswahili can be added later. */

export const REPO_URL = 'https://github.com/Victor-Wambua/paybill-reconcile';
export const APP_VERSION = '0.1.0';

export const s = {
  appName: 'Paybill Reconcile',
  tagline: 'Match a paybill statement to what customers owe, in your browser.',
  skip: 'Skip to the content',
  nav: { home: 'Home', data: 'Data', review: 'Review', reconcile: 'Reconcile', help: 'Help' },
  banner: {
    line: 'Demo on synthetic data.',
    lineMore: 'It stays in this browser.',
    details: 'Details',
    title: 'About this demo',
    body: [
      'Everything here is invented: the statement, the customers and the phone numbers. Nothing is uploaded; the page has no server to send it to.',
      'The sample statement layout is synthetic. It was not checked against a live Safaricom export, which is why loading a file has a column-mapping step.',
      'This demo keeps its data in this browser only. Another visitor, another browser or another device sees nothing of yours.',
    ],
    reset: 'Reset demo',
    resetNote: 'Deletes the database kept in this browser and starts again.',
    source: 'Source code on GitHub',
    close: 'Close',
    tryTitle: 'Try this',
  },
  tryThis: [
    'Load the sample statement and the sample accounts.',
    'Run matching and read the summary: matched exactly, matched after tidying, suggestions, unmatched.',
    'Open the review queue. Accept a fuzzy suggestion, split one payment across two invoices and park one row.',
    'Find a duplicate receipt and a reversal, and see how each was handled.',
    'Open Reconcile and check that it adds up to the statement total.',
    'Export the exceptions and the month-end summary.',
    'Close the period, then try to load the same statement again.',
  ],
  home: {
    title: 'From a paybill statement to a reconciled ledger',
    lede: 'Load the statement and the list of what customers owe. Each payment is matched to a customer and an invoice, the doubtful ones are explained and queued for a person, and the total adds up to the statement to the shilling.',
    loadSample: 'Load the sample statement and accounts',
    loadingSample: 'Loading the sample…',
    chooseFiles: 'Use your own files',
    steps: {
      statement: 'Load the statement',
      owed: 'Load what customers owe',
      match: 'Run matching',
      review: 'Review the doubtful payments',
      reconcile: 'Reconcile and close the period',
    },
    notDoing: 'What this does not do',
    notDoingList: [
      'It does not connect to Safaricom, a bank or an accounting package. You bring a file.',
      'It does not move or ask for money.',
      'It does not guarantee a match is right. The doubtful ones are the point.',
      'It does not give accounting or tax advice. Confirm with a professional.',
    ],
  },
  errors: {
    generic: 'Something went wrong and nothing was changed. Try again.',
    engine:
      'The matching engine could not start in this browser. Try a current version of Chrome, Firefox or Safari.',
  },
  shortcuts: [
    ['j', 'Next payment'],
    ['k', 'Previous payment'],
    ['a', 'Accept the best suggestion'],
    ['c', 'Choose another account'],
    ['s', 'Split across invoices'],
    ['p', 'Park'],
    ['n', 'Mark as not ours'],
    ['u', 'Undo the decision'],
    ['/', 'Search the queue'],
    ['?', 'Show these shortcuts'],
  ] as const,
  privacy: {
    holds:
      'The browser holds one database in IndexedDB: the statement rows, the customer list, your matches and the decision log, and the column choices you saved. It stays until you clear it or the browser evicts it. There is no automatic expiry.',
    nothing:
      'Nothing is uploaded. The page has no server, no analytics and makes no requests to other sites. The test suite proves that on every run.',
    phones:
      'Phone numbers are masked on screen and in exports. Turning on full numbers affects only what you see and what you export now; it is not remembered.',
    law: 'A real statement holds names and phone numbers, which are personal data. If you use this with real data, your business has duties under the Data Protection Act 2019: a lawful reason to hold the data, telling people, keeping only what you need, keeping it safe, and deleting it when you are done. The app has no server to breach, but a shared computer can still be opened by the next person who uses it. Not legal advice; confirm with a professional.',
  },
} as const;

export const STATE_LABEL: Record<string, string> = {
  new: 'Not matched yet',
  unmatched: 'No match',
  suggested: 'Suggestion',
  matched: 'Matched',
  parked: 'Parked',
  excluded: 'Excluded',
};

export const EXCLUDE_LABEL: Record<string, string> = {
  failed: 'Failed',
  zero: 'Zero amount',
  money_out: 'Money out',
  duplicate: 'Duplicate',
  reversed: 'Reversed',
  reversal: 'Reversal',
  not_ours: 'Not ours',
};

export const CONFIDENCE_LABEL: Record<string, string> = {
  exact: 'Exact',
  strong: 'Strong',
  plausible: 'Plausible',
  weak: 'Weak',
};

export const VIEW_LABEL = {
  review: 'Needs a person',
  suggested: 'Suggestions',
  unmatched: 'No match',
  parked: 'Parked',
  matched: 'Matched',
  excluded: 'Excluded',
  all: 'All',
} as const;

export const BUCKET_LABEL = {
  matchedAuto: 'Matched on their own',
  matchedReviewed: 'Matched after review',
  parked: 'Parked',
  awaiting: 'Awaiting a decision',
  excluded: 'Excluded',
} as const;
