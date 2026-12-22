export interface SubjectLecturerResponse {
  id: string;
  name: string;
  /** Approved resources of the subject with this lecturer. */
  count: number;
}

export interface SubjectYearResponse {
  year: number;
  count: number;
}
