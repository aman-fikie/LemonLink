export type CallType = 'audio' | 'video';

export type CallStatus =
  | 'ringing'
  | 'accepted'
  | 'declined'
  | 'missed'
  | 'cancelled'
  | 'ended'
  | 'failed';

export interface CallRecord {
  id: string;
  caller_id: string;
  callee_id: string;
  type: CallType;
  status: CallStatus;
  started_at: Date | string;
  answered_at: Date | string | null;
  ended_at: Date | string | null;
  ended_by: string | null;
}
