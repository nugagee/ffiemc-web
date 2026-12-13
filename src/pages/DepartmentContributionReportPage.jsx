import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { authApi, formatApiError } from "../lib/api";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";

const money = (n) => `₦${Number(n || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

export default function DepartmentContributionReportPage() {
  const { departmentSlug, monthSlug } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    authApi.getPublicDepartmentContributionReport(departmentSlug, monthSlug)
      .then(setData)
      .catch((err) => setError(formatApiError(err.message) || "Could not load this report"));
  }, [departmentSlug, monthSlug]);

  if (error) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3">
        <p className="text-gray-600">{error}</p>
        <Button asChild variant="outline"><Link to="/">Go home</Link></Button>
      </div>
    );
  }
  if (!data) return <div className="min-h-[50vh] flex items-center justify-center text-gray-500">Loading report…</div>;

  const payments = Array.isArray(data.payments) ? data.payments : [];
  return (
    <div className="min-h-screen bg-gradient-to-br from-amber-50 via-white to-orange-50 py-12">
      <div className="max-w-3xl mx-auto px-4">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <p className="text-sm font-semibold text-amber-800">{data.department?.name}</p>
          <h1 className="text-3xl font-bold text-gray-900 mt-1">{data.month?.label} report</h1>
          <p className="text-gray-600 mt-2">{money(data.summary?.total_raised)} from {data.summary?.contribution_count || 0} payments</p>
          <Card className="mt-6 border-0 shadow-lg">
            <CardContent className="p-0 divide-y">
              {payments.length === 0 && <p className="p-6 text-sm text-gray-500">No payments recorded yet.</p>}
              {payments.map((row) => (
                <div key={`${row.full_name}-${row.payment_date}-${row.amount}`} className="flex items-center justify-between px-5 py-3">
                  <div>
                    <p className="font-medium text-gray-900">{row.full_name}</p>
                    <p className="text-xs text-gray-500">{row.payment_date || ""}</p>
                  </div>
                  <p className="font-semibold text-gray-900">{money(row.amount)}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
}
