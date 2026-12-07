import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { NoModule } from '../../access-control/public/declarations.js';
import { clientInfo } from '../../identity/api/client-info.js';
import {
  type AuthContext,
  CurrentAuth,
  PlatformOnly,
  Public,
} from '../../identity/public/auth-context.js';
import { LogoDeliveryService } from '../application/logo-delivery.service.js';
import { LogoService } from '../application/logo.service.js';
import {
  FileStatusDto,
  LogoStateDto,
  RegisterLogoUploadDto,
  SetLogoDto,
  UploadRegisteredDto,
} from './dto.js';

type Req = Parameters<typeof clientInfo>[0];
interface ResLike {
  setHeader(name: string, value: string): void;
  status(code: number): ResLike;
  end(): void;
}

/** Logo van een onderneming instellen in de Control Plane. */
@ApiTags('platform-logo')
@ApiBearerAuth()
@ApiCookieAuth()
@PlatformOnly()
@Controller('platform/tenants/:tenantId/logo')
export class PlatformLogoController {
  constructor(private readonly logo: LogoService) {}

  @Post('uploads')
  @ApiCreatedResponse({ type: UploadRegisteredDto })
  register(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() dto: RegisterLogoUploadDto,
  ): Promise<UploadRegisteredDto> {
    return this.logo.registerUpload(tenantId, auth.subject, dto);
  }

  @Post('uploads/:fileId/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: FileStatusDto })
  complete(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ): Promise<FileStatusDto> {
    return this.logo.completeUpload(tenantId, auth.subject, fileId);
  }

  @Get('uploads/:fileId')
  @ApiOkResponse({ type: FileStatusDto })
  status(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ): Promise<FileStatusDto> {
    return this.logo.uploadStatus(tenantId, fileId);
  }

  @Put()
  @ApiOkResponse({ type: LogoStateDto })
  async set(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Body() dto: SetLogoDto,
  ): Promise<LogoStateDto> {
    return this.logo.setLogo(tenantId, auth.subject, dto.fileId);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(
    @CurrentAuth() auth: AuthContext,
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
  ): Promise<void> {
    return this.logo.removeLogo(tenantId, auth.subject);
  }
}

/** Publieke levering van het logo (pre- en post-login); zie `LogoDeliveryService`. */
@ApiTags('public-logo')
@NoModule()
@Controller('public/tenants/:tenantId/logo')
export class PublicLogoController {
  constructor(private readonly delivery: LogoDeliveryService) {}

  @Public()
  @Get(':fileId')
  @ApiProduces('image/png', 'image/jpeg', 'image/webp')
  @ApiOkResponse({ description: 'De afbeelding. 304 bij een ongewijzigde `If-None-Match`.' })
  async get(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Req() req: Req,
    @Res() res: ResLike & NodeJS.WritableStream,
  ): Promise<void> {
    const out = await this.delivery.deliver(tenantId, fileId, clientInfo(req).ip, ifNoneMatch);
    // Een logo is publiek bedoeld: cachebaar (de URL bevat het bestand-id), embedbaar vanaf andere
    // oorsprongen, maar nooit uitvoerbaar of te interpreteren als iets anders dan het opgeslagen type.
    res.setHeader('ETag', out.etag);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    if (!out.body) {
      res.status(HttpStatus.NOT_MODIFIED).end();
      return;
    }
    res.setHeader('Content-Type', out.mimeType);
    res.setHeader('Content-Length', String(out.sizeBytes));
    res.setHeader('Content-Disposition', 'inline');
    out.body.pipe(res);
  }
}
