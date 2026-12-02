import { resolveFeatureStates } from '@/lib/firm/features';
import { SUBJECT_TYPES, SUBJECT_TYPE_NAMES, type SubjectType } from './dto/subjects';

/** The subject types the firm's installed practice areas serve; a removed area's type is not there to an app. */
export async function installedSubjectTypes(firmId: string): Promise<SubjectType[]> {
  const states = await resolveFeatureStates(firmId);
  return SUBJECT_TYPE_NAMES.filter((t) => states[SUBJECT_TYPES[t]].available);
}
