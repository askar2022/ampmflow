import { join } from "path";
import { runDailyExcelBackup } from "../src/lib/daily-excel-backup";

async function main() {
  const result = await runDailyExcelBackup({
    writeDir: join(process.cwd(), "backups"),
  });
  console.log(`EXCEL_COUNT=${result.files.length}`);
  for (const file of result.files) {
    console.log(`EXCEL_FILE=${file}`);
  }
  if (result.emailed) {
    console.log(`Emailed ${result.files.length} Excel file(s) to ${result.to.join(", ")}`);
  } else if (result.emailError) {
    console.warn(
      `Excel email failed (Backblaze upload will still run): ${result.emailError}`,
    );
  } else {
    console.log("No Excel email recipients configured.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
