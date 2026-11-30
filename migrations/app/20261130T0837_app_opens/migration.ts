#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0fe14332d401ddbfc5b757c372f0c8c2509f7768837581da1b3d98c4e854db12/contract';
import startContract from '../../snapshots/0fe14332d401ddbfc5b757c372f0c8c2509f7768837581da1b3d98c4e854db12/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d7cdabfa4f83eea8a132e5beaf404f643caea834d88f48f2ad357ac51771d102/contract';
import endContract from '../../snapshots/d7cdabfa4f83eea8a132e5beaf404f643caea834d88f48f2ad357ac51771d102/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, lit, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'appOpen',
        columns: [
          col('firstAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('lastAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-temporal@1' },
          }),
          col('opens', 'int4', {
            notNull: true,
            default: lit(1),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('platform', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('schoolId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'appOpen',
        constraint: 'appOpen_userId_key',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'appOpen',
        index: 'appOpen_schoolId_idx_82b454d7',
        columns: ['schoolId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
