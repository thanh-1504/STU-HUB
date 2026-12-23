import type { PublicResourceResponse } from '../../resources/dto/public-resource.response';

export interface SavedStateResponse {
  saved: boolean;
}

export interface SavedResourceResponse extends PublicResourceResponse {
  savedAt: string;
}
