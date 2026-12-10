const safeLogValue = (value) => {
  let text;

  if (typeof value === 'string') {
    text = value;
  } else if (value instanceof Error) {
    text = value.stack || `${value.name}: ${value.message}`;
  } else if (value !== null && typeof value === 'object') {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
    if (text === undefined) text = String(value);
  } else {
    text = String(value);
  }

  return text.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
};

module.exports = { safeLogValue };
