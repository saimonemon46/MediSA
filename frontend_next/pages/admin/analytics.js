import React, { useState, useEffect } from 'react';
import Layout from '../../components/Layout';
import { getDjangoBase, getAuthHeaders } from '../../lib/api';

export default function AdminAnalytics() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${getDjangoBase()}/admin/analytics`, { headers: getAuthHeaders() })
      .then((r) => r.json())
      .then((res) => {
        if (res.success) {
          setData(res);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const ai = data?.ai_telemetry;

  return (
    <Layout activePage="admin-analytics">
      <div className="page-header">
        <div>
          <h1 className="page-title">SaaS Platform & Federated Node Analytics</h1>
          <p className="page-subtitle">AI model latency, token consumption, specialty demand, and Bangladeshi hospital node status</p>
        </div>
      </div>

      {/* AI Telemetry Metrics */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">GEMINI VISION CALLS</div>
          <div className="stat-value text-teal">{ai?.gemini_vision_calls ?? 0}</div>
          <div className="stat-desc">Prescription & symptom images</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">LANGGRAPH TRIAGE RUNS</div>
          <div className="stat-value text-amber">{ai?.langgraph_triage_runs ?? 0}</div>
          <div className="stat-desc">Multi-turn diagnostic sessions</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">FAISS RAG QUERIES</div>
          <div className="stat-value text-green">{ai?.rag_faiss_queries ?? 0}</div>
          <div className="stat-desc">Vector index similarity searches</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">AVERAGE INFERENCE</div>
          <div className="stat-value">{ai?.average_triage_time_ms ?? 0} ms</div>
          <div className="stat-desc">End-to-end response latency</div>
        </div>
      </div>

      <div className="dashboard-columns" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', marginTop: '28px' }}>
        {/* Specialty Demand Distribution */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">📊 Triage Volume by Medical Specialty</h3>
          </div>
          <div className="card-body">
            {loading ? (
              <p>Loading analytics...</p>
            ) : !data?.specialty_distribution || data.specialty_distribution.length === 0 ? (
              <div className="empty-state">No specialty data available.</div>
            ) : (
              <div className="specialty-bars-list">
                {data.specialty_distribution.map((s, idx) => {
                  const maxCount = Math.max(...data.specialty_distribution.map((x) => x.count), 1);
                  const pct = Math.round((s.count / maxCount) * 100);
                  return (
                    <div key={idx} style={{ marginBottom: '14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px', fontSize: '14px' }}>
                        <strong>{s.specialist}</strong>
                        <span>{s.count} cases</span>
                      </div>
                      <div className="progress-bar-container">
                        <div className="progress-bar-fill" style={{ width: `${pct}%`, background: 'var(--teal)' }}></div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Federated Hospital Nodes Status */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">🌐 Federated Hospital Partitions (FRAG Nodes)</h3>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {loading ? (
              <div style={{ padding: '20px' }}>Loading node network...</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Node ID</th>
                    <th>Hospital</th>
                    <th>Synced Records</th>
                    <th>Status</th>
                    <th>Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.hospital_nodes?.map((node) => (
                    <tr key={node.node_id}>
                      <td><code>{node.node_id}</code></td>
                      <td><strong>{node.name}</strong></td>
                      <td>{node.synced_cases.toLocaleString()}</td>
                      <td>
                        <span className={`status-pill ${node.status === 'ONLINE' ? 'status-confirmed' : 'status-pending'}`}>
                          {node.status}
                        </span>
                      </td>
                      <td>{node.latency_ms} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </Layout>
  );
}
