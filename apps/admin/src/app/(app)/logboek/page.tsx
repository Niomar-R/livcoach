'use client';

import { useState } from 'react';
import { Tabs } from '../../../components/Tabs';
import { client } from '../../../lib/api';
import { useAsync } from '../../../lib/useAsync';
import { usePageTitle } from '../../../lib/usePageTitle';
import { AuditTab, SecurityTab } from './LogTabs';

const TABS = [
  { id: 'audit', label: 'Auditlog' },
  { id: 'security', label: 'Beveiligingslog' },
];

export default function LogPage() {
  usePageTitle('Logboek');
  const [tab, setTab] = useState('audit');
  // Ondernemingen voor het filter en om namen bij de id's te tonen.
  const tenants = useAsync(() => client.listTenants({ limit: 100 }), []);
  const list = tenants.data?.items ?? [];

  return (
    <>
      <h1>Logboek</h1>
      <Tabs label="Logboeken" tabs={TABS} active={tab} onChange={setTab}>
        {tab === 'audit' ? <AuditTab tenants={list} /> : <SecurityTab tenants={list} />}
      </Tabs>
    </>
  );
}
