import { createElement } from 'react';
import { colors, radius, spacing } from '../theme/theme';

// Web stand-in for @react-native-community/datetimepicker (Prototype 12),
// which has no web version. Uses the browser's own date or time input and
// calls onValueChange(event, date) like the native picker, so RideForm and
// App.js (handleDeparturePicked) work unchanged. Only the props the app
// passes are supported: value, mode ('date' | 'time'), minimumDate,
// minuteInterval, onValueChange.

const pad = (n) => String(n).padStart(2, '0');
const toDateValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTimeValue = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// The picked value as a Date. For 'date' only the day matters, for 'time'
// only the hour and minute (App.js combines the two).
export function parsePickedValue(mode, text, base) {
  if (typeof text !== 'string' || text === '') return null;
  const result = new Date(base);
  if (mode === 'date') {
    const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    result.setFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  } else {
    const match = text.match(/^(\d{2}):(\d{2})/);
    if (!match) return null;
    result.setHours(Number(match[1]), Number(match[2]), 0, 0);
  }
  return Number.isNaN(result.getTime()) ? null : result;
}

export default function DateTimePicker({ value, mode = 'date', minimumDate, minuteInterval, onValueChange }) {
  const base = value instanceof Date ? value : new Date();
  const props = {
    type: mode === 'time' ? 'time' : 'date',
    value: mode === 'time' ? toTimeValue(base) : toDateValue(base),
    'aria-label': mode === 'time' ? 'Departure time' : 'Departure date',
    autoFocus: true,
    onChange: (event) => {
      const picked = parsePickedValue(mode, event.target.value, base);
      if (picked) onValueChange?.({ type: 'set' }, picked);
    },
    style: {
      fontSize: 18,
      padding: spacing.md,
      marginTop: spacing.sm,
      borderRadius: radius.md,
      border: `1px solid ${colors.border || '#CBD5E1'}`,
      color: colors.text,
      backgroundColor: colors.surface || '#FFFFFF',
    },
  };
  if (mode === 'date' && minimumDate instanceof Date) props.min = toDateValue(minimumDate);
  if (mode === 'time' && minuteInterval) props.step = minuteInterval * 60;
  return createElement('input', props);
}
