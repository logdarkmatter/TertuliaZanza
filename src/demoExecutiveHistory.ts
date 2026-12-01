import type { ExecutiveSnapshot } from './governance';

export const demoGroupStartedAt = '2026-04-04T15:00:00.000Z';
export const demoCurrentExecutiveStartedAt = '2026-10-18T15:00:00.000Z';

const presidencyStartedAt = '2026-07-18T17:00:00.000Z';
const presidencyUpdatedAt = '2026-09-06T16:00:00.000Z';
const presidencyMandateId = 'demo-sunset-presidency';

const presidencyRoles: ExecutiveSnapshot['roles'] = [
  { id: 'demo-sunset-president', kind: 'president', title: 'Presidente', personId: 'ana-costa' },
  { id: 'demo-sunset-walks', kind: 'minister', title: 'Ministério das Caminhadas', personId: 'miguel-santos' },
  { id: 'demo-sunset-meetups', kind: 'minister', title: 'Ministério dos Encontros', personId: 'francisca-lima' },
  { id: 'demo-sunset-communications', kind: 'minister', title: 'Ministério da Comunicação', personId: 'beatriz-ribeiro' },
  { id: 'demo-sunset-long-trails', kind: 'minister', title: 'Trilhos Longos', personId: 'joao-neves', parentRoleId: 'demo-sunset-walks' },
  { id: 'demo-sunset-short-trails', kind: 'minister', title: 'Trilhos Curtos', personId: 'sofia-gomes', parentRoleId: 'demo-sunset-walks' },
];

export const demoExecutiveHistory: ExecutiveSnapshot[] = [
  {
    id: 'demo-sunset-presidency-final',
    mandateId: presidencyMandateId,
    model: 'presidential',
    roles: presidencyRoles,
    delegateId: 'miguel-santos',
    startedAt: presidencyUpdatedAt,
    endedAt: demoCurrentExecutiveStartedAt,
    change: 'leadership-election',
    sample: true,
  },
  {
    id: 'demo-sunset-presidency-first',
    mandateId: presidencyMandateId,
    model: 'presidential',
    roles: presidencyRoles.map((role) => role.id === 'demo-sunset-short-trails' ? { ...role, personId: undefined } : role),
    delegateId: 'miguel-santos',
    startedAt: presidencyStartedAt,
    endedAt: presidencyUpdatedAt,
    change: 'appointment',
    sample: true,
  },
  {
    id: 'demo-sunset-monarchy-final',
    mandateId: 'demo-sunset-monarchy',
    model: 'monarchy',
    roles: [
      { id: 'demo-sunset-king', kind: 'king', title: 'Rei', personId: 'diogo-lopes' },
      { id: 'demo-sunset-plans-councilor', kind: 'councilor', title: 'Conselheira dos Planos', personId: 'sofia-gomes' },
      { id: 'demo-sunset-routes-councilor', kind: 'councilor', title: 'Conselheiro dos Percursos', personId: 'miguel-santos' },
    ],
    startedAt: demoGroupStartedAt,
    endedAt: presidencyStartedAt,
    change: 'model-election',
    sample: true,
  },
];
