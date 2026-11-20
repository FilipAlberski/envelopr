import type { StatementImportInput, StatementImportResultDto } from "@envelopr/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Money } from "@/components/money";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { api, errorMessage } from "@/lib/api";
import { accountsQuery, invalidateLedger } from "@/lib/queries";
import {
  decodeStatement,
  fields,
  type Mapping,
  matchColumns,
  type Preset,
  presets,
  previewStatement,
  readStatement,
} from "@/lib/statement-csv";

const selectClass = "h-9 min-w-0 rounded-md border bg-background px-2 text-sm";
const limit = 2000;

function StatementImport({ budgetId, currency }: { budgetId: string; currency: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data: accounts = [] } = useQuery(accountsQuery(budgetId));
  const openAccounts = accounts.filter((account) => !account.closed);
  const [accountId, setAccountId] = useState("");
  const [preset, setPreset] = useState<Preset>("generic");
  const [file, setFile] = useState("");
  const [fileName, setFileName] = useState("");
  const [statement, setStatement] = useState<ReturnType<typeof readStatement>>();
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<StatementImportResultDto>();
  const submit = useMutation({
    mutationFn: (body: StatementImportInput) =>
      api<StatementImportResultDto>(`/api/budgets/${budgetId}/data/import`, {
        method: "POST",
        body,
      }),
    onSuccess: (response) => {
      setResult(response);
      return invalidateLedger(qc, budgetId);
    },
  });
  const headers = statement?.records[statement.header] ?? [];
  const source = statement?.records.slice(statement.header + 1) ?? [];
  const preview = previewStatement(source, (statement?.header ?? 0) + 1, mapping, currency);
  const target = accountId || (openAccounts.length === 1 ? openAccounts[0]?.id : "");
  const mapped = Object.values(mapping);
  const validMapping =
    mapping.date !== undefined &&
    mapping.amount !== undefined &&
    new Set(mapped).size === mapped.length;
  const busy = reading || submit.isPending;

  function detect(text: string, format: Preset) {
    try {
      const sheet = readStatement(text, format);
      if (sheet.records.length - sheet.header - 1 > limit) {
        setError(t("data.tooManyRows", { limit }));
        setStatement(undefined);
        return;
      }
      setStatement(sheet);
      setMapping(matchColumns(sheet.records[sheet.header] ?? [], format));
    } catch {
      setError(t("data.invalidFile"));
      setStatement(undefined);
    }
  }

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    setFile("");
    setFileName(selected?.name ?? "");
    setStatement(undefined);
    setResult(undefined);
    setError("");
    if (!selected) return;
    if (selected.size > 1024 * 1024) {
      setError(t("data.fileSize"));
      return;
    }
    setReading(true);
    try {
      const text = decodeStatement(await selected.arrayBuffer());
      setFile(text);
      detect(text, preset);
    } catch {
      setError(t("data.invalidFile"));
    } finally {
      setReading(false);
    }
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!target || !validMapping || preview.errors.length || !preview.rows.length || busy)
          return;
        setError("");
        setResult(undefined);
        submit.mutate({ accountId: target, rows: preview.rows });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="import-account">{t("data.account")}</Label>
          <select
            id="import-account"
            className={selectClass}
            value={target ?? ""}
            disabled={busy}
            onChange={(event) => {
              setAccountId(event.target.value);
              setResult(undefined);
            }}
          >
            <option value="">{t("data.chooseAccount")}</option>
            {openAccounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="import-preset">{t("data.preset")}</Label>
          <select
            id="import-preset"
            className={selectClass}
            value={preset}
            disabled={busy}
            onChange={(event) => {
              const next = event.target.value as Preset;
              setPreset(next);
              setError("");
              setResult(undefined);
              if (file) detect(file, next);
            }}
          >
            {presets.map((value) => (
              <option key={value} value={value}>
                {t(`data.presets.${value}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="import-file"
          className="peer sr-only"
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(event) => void load(event)}
        />
        <Label
          htmlFor="import-file"
          className={`${buttonVariants({ variant: "outline" })} cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:pointer-events-none peer-disabled:opacity-50`}
        >
          {t("data.file")}
        </Label>
        {fileName && (
          <span className="min-w-0 truncate text-sm text-muted-foreground">{fileName}</span>
        )}
      </div>
      {statement && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {fields.map((field) => (
              <div key={field} className="grid min-w-0 gap-1.5">
                <Label htmlFor={`csv-${field}`}>{t(`data.fields.${field}`)}</Label>
                <select
                  id={`csv-${field}`}
                  className={selectClass}
                  value={mapping[field] ?? ""}
                  disabled={busy}
                  onChange={(event) => {
                    const value = event.target.value;
                    setMapping((current) => ({
                      ...current,
                      [field]: value ? Number(value) : undefined,
                    }));
                    setResult(undefined);
                  }}
                >
                  <option value="">{t("data.noColumn")}</option>
                  {headers.map((name, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: column positions are the CSV identifiers
                    <option key={index} value={index}>
                      {index + 1}. {name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          {!validMapping && (
            <p className="text-sm text-muted-foreground">{t("data.mappingHint")}</p>
          )}
          {validMapping && (
            <div className="grid gap-2">
              <p className="text-sm">{t("data.preview", { count: preview.rows.length })}</p>
              {preview.errors.length > 0 && (
                <div role="alert" className="text-sm text-destructive">
                  <p>{t("data.invalidRows", { count: preview.errors.length })}</p>
                  <ul>
                    {preview.errors.slice(0, 5).map(({ row, issue }) => (
                      <li key={row}>
                        {t("data.rowError", { row, issue: t(`data.issues.${issue}`) })}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ul className="divide-y rounded-md border">
                {preview.rows.slice(0, 10).map((row, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: duplicate transactions are possible in a CSV
                  <li key={index} className="flex items-center gap-2 px-2 py-1.5 text-sm">
                    <time dateTime={row.date}>{row.date}</time>
                    <span className="min-w-0 flex-1 truncate">{row.payeeName || row.memo}</span>
                    <Money budgetId={budgetId} value={row.amount} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Button
            type="submit"
            className="w-fit"
            disabled={
              !target || !validMapping || !preview.rows.length || !!preview.errors.length || busy
            }
          >
            {t("data.import")}
          </Button>
        </>
      )}
      {(error || submit.isError) && (
        <p role="alert" className="text-sm text-destructive">
          {error || errorMessage(submit.error, t("common.error"))}
        </p>
      )}
      {result && (
        <p role="status" className="text-sm">
          {t("data.result", { ...result })}
        </p>
      )}
    </form>
  );
}

export function BudgetData({
  budgetId,
  currency,
  canEdit,
  canBackup,
}: {
  budgetId: string;
  currency: string;
  canEdit: boolean;
  canBackup: boolean;
}) {
  const { t } = useTranslation();
  const base = `/api/budgets/${budgetId}/data`;
  return (
    <>
      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle>{t("data.import")}</CardTitle>
            <CardDescription>{t("data.importHint")}</CardDescription>
          </CardHeader>
          <CardContent>
            <StatementImport key={budgetId} budgetId={budgetId} currency={currency} />
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t("data.export")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href={`${base}/transactions.csv`} download>
              {t("data.csv")}
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href={`${base}/budget.json`} download>
              {t("data.json")}
            </a>
          </Button>
          {canBackup && (
            <Button asChild variant="outline">
              <a href={`${base}/backup.json`} download>
                {t("data.backup")}
              </a>
            </Button>
          )}
        </CardContent>
      </Card>
    </>
  );
}
