import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  Legend,
} from 'recharts';
import { useReducedMotion } from 'framer-motion';
import type { FinanceSummary } from '../lib/types';
import { money } from '../lib/time';
const colors = ['#658766', '#bd9e63', '#b77b70', '#7e92a1', '#a58aa4', '#8a9c76', '#a69f93'];
export function ExpenseCharts({ summary }: { summary: FinanceSummary }) {
  const reduce = useReducedMotion();
  const format = (value: unknown) => money(Number(value), summary.currency);
  return (
    <div className="expense-charts">
      <section className="surface chart-card">
        <h2>Budget & commitments</h2>
        <p className="muted">Category limits alongside planned expenses.</p>
        <div
          className="chart-canvas"
          role="img"
          aria-label="Category budgets and committed amounts; values are also listed below"
        >
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={summary.byCategory}>
              <XAxis dataKey="category" tick={{ fontSize: 10, fill: 'var(--muted)' }} />
              <YAxis
                allowDecimals={false}
                tick={{ fill: 'var(--muted)' }}
                tickFormatter={(value) => money(Math.round(Number(value)), summary.currency)}
                width={54}
              />
              <Tooltip formatter={format} />
              <Legend
                formatter={(value) => <span style={{ color: 'var(--ink)' }}>{String(value)}</span>}
              />
              <Bar
                isAnimationActive={!reduce}
                dataKey="budgetMinor"
                name="Budget"
                fill="#bd9e63"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                isAnimationActive={!reduce}
                dataKey="committedMinor"
                name="Committed"
                fill="#658766"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <details>
          <summary>View category figures</summary>
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Budget</th>
                <th>Committed</th>
              </tr>
            </thead>
            <tbody>
              {summary.byCategory.map((row) => (
                <tr key={row.category}>
                  <th>{row.category}</th>
                  <td>{format(row.budgetMinor)}</td>
                  <td>{format(row.committedMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>
      <section className="surface chart-card">
        <h2>Where it goes</h2>
        <p className="muted">Share of committed expenses.</p>
        {summary.committedMinor ? (
          <div className="chart-canvas" role="img" aria-label="Committed spending by category">
            <ResponsiveContainer width="100%" height={240}>
              <PieChart>
                <Pie
                  isAnimationActive={!reduce}
                  data={summary.byCategory.filter((row) => row.committedMinor > 0)}
                  dataKey="committedMinor"
                  nameKey="category"
                  innerRadius={60}
                  outerRadius={90}
                >
                  {summary.byCategory
                    .filter((row) => row.committedMinor > 0)
                    .map((row, index) => (
                      <Cell key={row.category} fill={colors[index % colors.length]} />
                    ))}
                </Pie>
                <Tooltip formatter={format} />
                <Legend
                  formatter={(value) => (
                    <span style={{ color: 'var(--ink)' }}>{String(value)}</span>
                  )}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="empty-state">Your first expense will start this chart.</p>
        )}
      </section>
      <section className="surface chart-card timeline-chart">
        <h2>Spending over time</h2>
        <p className="muted">
          Daily incurred commitments and recorded payments, in the wedding timezone.
        </p>
        {summary.overTime.length ? (
          <>
            <div className="chart-canvas" role="img" aria-label="Daily committed and paid amounts">
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={summary.overTime}>
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                  <YAxis
                    allowDecimals={false}
                    width={54}
                    tickFormatter={(value) => money(Math.round(Number(value)), summary.currency)}
                  />
                  <Tooltip formatter={format} />
                  <Legend
                    formatter={(value) => (
                      <span style={{ color: 'var(--ink)' }}>{String(value)}</span>
                    )}
                  />
                  <Line
                    isAnimationActive={!reduce}
                    type="monotone"
                    dataKey="committedMinor"
                    name="Committed"
                    stroke="#658766"
                    dot={false}
                  />
                  <Line
                    isAnimationActive={!reduce}
                    type="monotone"
                    dataKey="paidMinor"
                    name="Paid"
                    stroke="#b77b70"
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <details>
              <summary>View daily figures</summary>
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Committed</th>
                    <th>Paid</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.overTime.map((row) => (
                    <tr key={row.date}>
                      <th>{row.date}</th>
                      <td>{format(row.committedMinor)}</td>
                      <td>{format(row.paidMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        ) : (
          <p className="empty-state">Daily totals appear as expenses and payments are recorded.</p>
        )}
      </section>
    </div>
  );
}
