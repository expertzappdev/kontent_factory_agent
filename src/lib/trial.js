const TRIAL_MS = 7 * 86_400_000;

/** The moment a trial ends: 7 days after the lead's first message. */
export const trialEnd = (createdAt) => new Date(createdAt.getTime() + TRIAL_MS);
