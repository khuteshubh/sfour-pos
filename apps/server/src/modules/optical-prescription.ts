export function mobileKey(value: unknown): string | null {
  const digits = String(value ?? '').replace(/\D/g, '');
  return (digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits) || null;
}

// Validate the recorded prescription before saving the historical record.
export function parsePrescription(body: Record<string, unknown>) {
  const doctor = String(body.doctor ?? '').trim();
  const date = new Date(String(body.prescribedAt ?? ''));
  if (!doctor || !Number.isFinite(date.getTime())) throw new Error('Doctor and valid prescription date are required');
  const values: Record<string, number | null> = {};
  for (const eye of ['right', 'left']) {
    for (const field of ['Sph', 'Cyl', 'Axis', 'Add', 'Pd']) {
      const key = eye + field;
      const raw = body[key];
      if (raw === '' || raw === null || raw === undefined) { values[key] = null; continue; }
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error(key + ' must be a number');
      if (['Sph', 'Cyl', 'Add'].includes(field) && !Number.isInteger(n * 4))
        throw new Error(key + ' must use 0.25 steps');
      if (field === 'Axis' && (!Number.isInteger(n) || n < 0 || n > 180))
        throw new Error(key + ' must be an integer from 0 to 180');
      if (field === 'Pd' && (n <= 0 || n > 100)) throw new Error(key + ' must be greater than 0 and at most 100');
      values[key] = n;
    }
    if (values[eye + 'Cyl'] && values[eye + 'Axis'] == null) throw new Error(eye + ' axis is required for nonzero cylinder');
  }
  if (values.rightSph == null && values.leftSph == null) throw new Error('Enter SPH for at least one eye');
  return { ...values, doctor, prescribedAt: date, notes: String(body.notes ?? '').trim() || null };
}
