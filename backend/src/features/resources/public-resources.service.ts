import { Injectable } from '@nestjs/common';
import type { ResourceType } from '../../generated/prisma/enums';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { Paginated } from '../../shared/utils/pagination';
import type { ListResourcesDto } from './dto/list-resources.dto';
import {
  PublicResourceDetailResponse,
  PublicResourceResponse,
  toPublicResourceDetailResponse,
  toPublicResourceResponse,
} from './dto/public-resource.response';
import { PublicResourcesRepository } from './public-resources.repository';
import { RELATED_LIMIT } from './resources.constants';

/** What guests can read: approved resources only, for everyone alike. */
@Injectable()
export class PublicResourcesService {
  constructor(private readonly repository: PublicResourcesRepository) {}

  async list({
    page,
    pageSize,
    sort,
    ...filters
  }: ListResourcesDto): Promise<Paginated<PublicResourceResponse>> {
    const [rows, total] = await this.repository.findPage(filters, sort, {
      page,
      pageSize,
    });
    return new Paginated(rows.map(toPublicResourceResponse), total, {
      page,
      pageSize,
    });
  }

  async detail(id: string): Promise<PublicResourceDetailResponse> {
    return toPublicResourceDetailResponse(await this.findOrThrow(id));
  }

  async listRelated(id: string): Promise<PublicResourceResponse[]> {
    const resource = await this.findOrThrow(id);
    const rows = await this.repository.findRelated(resource, RELATED_LIMIT);
    return rows.map(toPublicResourceResponse);
  }

  /** For features that hang on a public resource (solutions, votes). NOT_FOUND when hidden. */
  async getType(id: string): Promise<ResourceType> {
    const row = await this.repository.findType(id);
    if (!row) throw new AppException(ErrorCode.NOT_FOUND);
    return row.type;
  }

  /** The same answer for a missing and a hidden resource. */
  private async findOrThrow(id: string) {
    const row = await this.repository.findById(id);
    if (!row) throw new AppException(ErrorCode.NOT_FOUND);
    return row;
  }
}
