// Lógica pura da página (sem DOM nem rede).
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function visibleDay(now, dayDates) {
  const today = localDate(now);
  const tomorrowD = new Date(now); tomorrowD.setDate(tomorrowD.getDate() + 1);
  const tomorrow = localDate(tomorrowD);
  if (now.getHours() >= 22 && dayDates.has(tomorrow)) return { date: tomorrow, label: 'Amanhã', missing: false };
  return { date: today, label: 'Hoje', missing: !dayDates.has(today) };
}

export function partitionTasks(tasks, day) {
  const main = tasks.find((t) => t.id === day.mainTaskId) ?? null;
  const extras = tasks.filter((t) => t.scheduledFor === day.date && t !== main);
  const waiting = tasks
    .filter((t) => !t.done && t.scheduledFor !== day.date && t !== main)
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  return { main, extras, waiting };
}

export function deliveryProgress(tasks, deliveryId) {
  const mine = tasks.filter((t) => t.deliveryId === deliveryId);
  return { done: mine.filter((t) => t.done).length, total: mine.length };
}
