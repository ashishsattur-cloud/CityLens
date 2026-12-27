export async function nextReferenceId(Report) {
  const counters = Report.db.collection('counters');
  const ids = await Report.find({ referenceId: /^CL-/ }).select('referenceId').lean();
  const max = ids.reduce((value, item) => Math.max(value, Number(item.referenceId.split('-')[1]) || 0), 0);
  // Never let the counter fall behind IDs already in the database (old or seeded reports).
  await counters.updateOne({ _id: 'report' }, { $max: { seq: max } }, { upsert: true });
  // $inc is atomic, so two simultaneous submissions always get different numbers.
  const counter = await counters.findOneAndUpdate({ _id: 'report' }, { $inc: { seq: 1 } }, { returnDocument: 'after' });
  return `CL-${counter.seq}`;
}
export const isValidObjectId = (id) => /^[a-f0-9]{24}$/i.test(String(id));
