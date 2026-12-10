const TIMEZONE_OPTIONS = [
  { value: '', label: 'No adjustment' },
  ...[
    'Europe/Amsterdam', 'Europe/London', 'Europe/Berlin', 'Europe/Brussels', 'Europe/Paris',
    'Europe/Madrid', 'Europe/Rome', 'Europe/Stockholm', 'Europe/Oslo', 'Europe/Copenhagen',
    'Europe/Helsinki', 'Europe/Warsaw', 'Europe/Vienna', 'Europe/Zurich', 'Europe/Lisbon',
    'Europe/Dublin', 'Europe/Athens', 'Europe/Istanbul',
  ].map((timezone) => ({
    value: timezone,
    label: timezone.replace('Europe/', '').replace(/_/g, ' '),
    group: 'Europe',
  })),
  ...[
    'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
    'America/Toronto', 'America/Vancouver', 'America/Mexico_City', 'America/Sao_Paulo',
    'America/Argentina/Buenos_Aires',
  ].map((timezone) => ({
    value: timezone,
    label: timezone.replace('America/', '').replace(/_/g, ' '),
    group: 'Americas',
  })),
  ...[
    'Asia/Tokyo', 'Asia/Seoul', 'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Singapore',
    'Asia/Kolkata', 'Asia/Dubai', 'Australia/Sydney', 'Australia/Melbourne', 'Pacific/Auckland',
  ].map((timezone) => ({
    value: timezone,
    label: timezone.split('/').slice(1).join('/').replace(/_/g, ' '),
    group: 'Asia & Oceania',
  })),
];

export default TIMEZONE_OPTIONS;
