/** Completed consultations retain a doctor-initiated follow-up channel. */
export function chatMaySend(input: {
  status: string | null;
  closesAt: Date | null;
  now: Date;
  isDoctor: boolean;
  hasDoctorFollowUp: boolean;
}): boolean {
  const windowOpen = input.closesAt === null || input.closesAt.getTime() > input.now.getTime();
  if (input.status === 'IN_PROGRESS' || input.status === 'SCHEDULED') return windowOpen;
  if (input.status !== 'COMPLETED') return false;
  return (input.closesAt !== null && windowOpen) || input.isDoctor || input.hasDoctorFollowUp;
}
