import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UnprocessableApiException } from '../../../common/api-exception.js';
import { NoModule, RequiresPermission } from '../../access-control/public/declarations.js';
import { PERMISSIONS } from '../../access-control/public/permissions.js';
import { clientInfo } from '../../identity/api/client-info.js';
import { type AuthContext, CurrentAuth } from '../../identity/public/auth-context.js';
import { FileService } from '../application/file.service.js';
import { GrantService } from '../application/grant.service.js';
import {
  CreateGrantDto,
  DownloadUrlDto,
  FileStatusDto,
  GrantDto,
  RegisterUploadDto,
  UploadRegisteredDto,
} from './dto.js';

type Req = Parameters<typeof clientInfo>[0];

/**
 * Bestanden van de eigen onderneming (`/api/v1/files`). Files is een kernmodule (geen entitlement). De
 * onderneming komt uit de geverifieerde sessie; een id van een andere onderneming geeft 404.
 */
@ApiTags('files')
@ApiBearerAuth()
@ApiCookieAuth()
@NoModule()
@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FileService,
    private readonly grants: GrantService,
  ) {}

  @RequiresPermission(PERMISSIONS.filesFilesUpload)
  @Post('uploads')
  @ApiCreatedResponse({ type: UploadRegisteredDto })
  register(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: RegisterUploadDto,
  ): Promise<UploadRegisteredDto> {
    // Tenantgebruikers mogen alleen documenten uploaden; het logo loopt via de Control Plane.
    if (dto.purpose !== 'document') {
      throw new UnprocessableApiException(
        'purpose_not_allowed',
        'Dit doel is niet toegestaan voor een upload via dit endpoint.',
      );
    }
    return this.files.registerUpload(
      auth.tenantId as string,
      { type: 'user', id: auth.subject },
      { ...dto, purpose: 'document' },
    );
  }

  @RequiresPermission(PERMISSIONS.filesFilesUpload)
  @Post(':fileId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: FileStatusDto })
  complete(
    @CurrentAuth() auth: AuthContext,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ): Promise<FileStatusDto> {
    return this.files.confirmUpload(
      auth.tenantId as string,
      { type: 'user', id: auth.subject },
      fileId,
      { uploaderOnly: true },
    );
  }

  @RequiresPermission(PERMISSIONS.filesFilesRead)
  @Get(':fileId')
  @ApiOkResponse({ type: FileStatusDto })
  status(
    @CurrentAuth() auth: AuthContext,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ): Promise<FileStatusDto> {
    return this.files.status(auth.tenantId as string, auth.subject, fileId);
  }

  @RequiresPermission(PERMISSIONS.filesFilesRead)
  @Post(':fileId/download-url')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: DownloadUrlDto })
  downloadUrl(
    @CurrentAuth() auth: AuthContext,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
    @Req() req: Req,
  ): Promise<DownloadUrlDto> {
    return this.files.downloadUrl(
      auth.tenantId as string,
      auth.subject,
      fileId,
      clientInfo(req).ip,
    );
  }

  @RequiresPermission(PERMISSIONS.filesGrantsManage)
  @Get(':fileId/grants')
  @ApiOkResponse({ type: GrantDto, isArray: true })
  listGrants(
    @CurrentAuth() auth: AuthContext,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ): Promise<GrantDto[]> {
    return this.grants.list(auth.tenantId as string, fileId);
  }

  @RequiresPermission(PERMISSIONS.filesGrantsManage)
  @Post(':fileId/grants')
  @ApiCreatedResponse({ type: GrantDto })
  createGrant(
    @CurrentAuth() auth: AuthContext,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
    @Body() dto: CreateGrantDto,
  ): Promise<GrantDto> {
    return this.grants.create(auth.tenantId as string, auth.subject, fileId, dto);
  }

  @RequiresPermission(PERMISSIONS.filesGrantsManage)
  @Delete(':fileId/grants/:grantId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  revokeGrant(
    @CurrentAuth() auth: AuthContext,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
    @Param('grantId', new ParseUUIDPipe()) grantId: string,
  ): Promise<void> {
    return this.grants.revoke(auth.tenantId as string, auth.subject, fileId, grantId);
  }
}
