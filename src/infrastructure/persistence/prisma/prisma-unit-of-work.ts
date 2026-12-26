import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { OrgContext } from '@shared/kernel';
import type { TransactionScope, UnitOfWork } from '@shared/persistence';

export type PrismaDbExecutor = PrismaClient | Prisma.TransactionClient;

export class PrismaUnitOfWork implements UnitOfWork {
  private readonly activeTransactions = new Map<string, Prisma.TransactionClient>();

  constructor(private readonly prisma: PrismaClient) {}

  resolveExecutor(tx?: TransactionScope): PrismaDbExecutor {
    if (!tx) {
      return this.prisma;
    }
    return this.activeTransactions.get(tx.txId) ?? this.prisma;
  }

  async runInTransaction<T>(fn: (tx: TransactionScope) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (txClient) => {
        const txId = `pg_tx_${randomUUID()}`;
        this.activeTransactions.set(txId, txClient);
        try {
          return await fn({ txId });
        } finally {
          this.activeTransactions.delete(txId);
        }
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
  }

  async runInOrgTransaction<T>(
    _ctx: OrgContext,
    fn: (tx: TransactionScope) => Promise<T>,
  ): Promise<T> {
    return this.runInTransaction(fn);
  }
}
