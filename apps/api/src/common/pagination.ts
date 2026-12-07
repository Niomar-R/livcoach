import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BadRequestApiException } from './api-exception.js';

/** Cursorpaginering (SAAS_ARCHITECTURE.md §4.5): standaard 25, maximaal 100 items per pagina. */
export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

/** Basis voor de queryparameters van elk lijstendpoint; subklassen voegen hun eigen filters toe. */
export class PageQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_PAGE_SIZE, default: DEFAULT_PAGE_SIZE })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Ondoorzichtige cursor uit `nextCursor` van de vorige pagina.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ description: 'Alleen op verzoek: geef ook het totaal (duur).' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === true || value === 'true')
  @IsBoolean()
  includeTotal?: boolean;
}

export interface Page<T> {
  items: T[];
  /** `null` bij de laatste pagina. */
  nextCursor: string | null;
  /** Alleen aanwezig bij `includeTotal=true`. */
  total?: number;
}

export function encodeCursor(id: string): string {
  return Buffer.from(JSON.stringify({ v: 1, id }), 'utf8').toString('base64url');
}

/** Geeft de id uit een cursor, of gooit 400 `invalid_cursor`. De cursor is geen toegangsbewijs: de query blijft binnen RLS. */
export function decodeCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      v?: unknown;
      id?: unknown;
    };
    if (parsed.v === 1 && typeof parsed.id === 'string' && /^[0-9a-f-]{36}$/iu.test(parsed.id)) {
      return parsed.id;
    }
  } catch {
    // valt door naar de fout hieronder
  }
  throw new BadRequestApiException('invalid_cursor', 'De cursor is ongeldig.');
}

export interface PageArgs {
  take: number;
  cursor?: { id: string };
  skip?: number;
}

/**
 * Gedeelde paginering. `fetch` voert de query uit met Prisma-argumenten (`take`, `cursor`, `skip`) en
 * moet op `id` sorteren (UUIDv7: tijdgeordend, dus stabiel). `count` wordt alleen aangeroepen bij
 * `includeTotal=true`.
 */
export async function paginate<T extends { id: string }>(
  query: PageQueryDto,
  fetch: (args: PageArgs) => Promise<T[]>,
  count?: () => Promise<number>,
): Promise<Page<T>> {
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  const cursorId = decodeCursor(query.cursor);
  const rows = await fetch({
    take: limit + 1,
    ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
  });
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const page: Page<T> = {
    items,
    nextCursor: rows.length > limit && last ? encodeCursor(last.id) : null,
  };
  if (query.includeTotal && count) page.total = await count();
  return page;
}

/** Filter-DTO-hulp: een optionele tenant-id in een platformquery. */
export class TenantFilterDto extends PageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  tenantId?: string;
}
