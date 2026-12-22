import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
import { Roles } from '../../shared/decorators/roles.decorator';
import type { AuthUser } from '../../shared/types/auth-user';
import { ListReportsDto, ResolveReportDto } from './dto/report.dto';
import { ReportsService } from './reports.service';

@ApiBearerAuth()
@Roles('MODERATOR', 'ADMIN')
@Controller('mod/reports')
export class ModReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  list(@Query() query: ListReportsDto) {
    return this.reports.list(query);
  }

  @HttpCode(200)
  @Post(':id/resolve')
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveReportDto,
  ) {
    return this.reports.resolve(user, id, dto);
  }
}
