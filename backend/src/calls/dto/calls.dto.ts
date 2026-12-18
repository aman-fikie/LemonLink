import { IsIn, IsUUID } from 'class-validator';

export class CreateCallDto {
  @IsUUID()
  calleeId!: string;

  @IsIn(['audio', 'video'])
  type!: 'audio' | 'video';
}

export interface CallDto {
  id: string;
  callerId: string;
  calleeId: string;
  type: 'audio' | 'video';
  status: string;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  endedBy: string | null;
}

export interface IceServerDto {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface TurnCredentialsDto {
  iceServers: IceServerDto[];
}

export interface EndCallDto {
  reason?: 'ended' | 'failed';
}
