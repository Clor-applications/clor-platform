/** The day's parts for the ring: on time, late, on leave, absent, and the rest not in yet (or not marked, on a past day). */
export function dayParts(data, isToday) {
  const inn = data.present + data.halfDay;
  const late = Math.min(inn, data.late.length);
  const rest = Math.max(0, data.headcount - inn - data.onLeave - data.absent);
  return {
    total: Math.max(data.headcount, inn + data.onLeave + data.absent),
    middle: `${Math.min(100, Math.round((inn / Math.max(1, data.headcount)) * 100))}%`,
    middleWords: `${inn} of ${data.headcount} in`,
    parts: [
      { key: 'onTime', label: 'In on time', value: inn - late, tone: 'pos' },
      { key: 'late', label: 'In late', value: late, tone: 'warn' },
      { key: 'leave', label: 'On leave', value: data.onLeave, tone: 'info' },
      { key: 'absent', label: 'Absent', value: data.absent, tone: 'neg' },
      { key: 'rest', label: isToday ? 'Not in yet' : 'Not marked', value: rest, tone: 'none' },
    ],
  };
}
