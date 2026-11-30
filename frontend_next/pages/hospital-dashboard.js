import React, { useEffect } from 'react';
import { useRouter } from 'next/router';
import Layout from '../components/Layout';

export default function HospitalDashboardRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/admin/hospital-erp');
  }, [router]);

  return (
    <Layout activePage="admin-hospital-erp">
      <div className="card">
        <p className="text-muted">Redirecting to Hospital ERP & Live Intake Board...</p>
      </div>
    </Layout>
  );
}
