"use client"

import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid } from "recharts"
import { CHART_MARGIN, X_AXIS, Y_AXIS } from "@/lib/chart-style"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export function MyReadinessHistory({ data }: { data: { date: string; readiness_score: number }[] }) {
  if (data.length === 0) {
    return (
      <Card>
        <CardContent className="text-muted-foreground py-12 text-center">
          No readiness data yet. Log your first check-in to see your trend.
        </CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Readiness score (last 30 days)</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={CHART_MARGIN}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="date" tickFormatter={(d) => d.slice(5)} {...X_AXIS} />
              <YAxis domain={[0, 100]} {...Y_AXIS} />
              <Tooltip />
              <ReferenceLine y={70} stroke="var(--success)" strokeDasharray="3 3" />
              <ReferenceLine y={40} stroke="var(--error)" strokeDasharray="3 3" />
              <Line type="monotone" dataKey="readiness_score" stroke="var(--primary)" strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  )
}
