/**
 * One-shot: set a new password for askar@automationllc.org
 * Usage: npx tsx scripts/reset-platform-admin-password.ts "NewPasswordHere"
 */
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { PLATFORM_ADMIN_EMAIL } from "../src/lib/platform";

async function main() {
  const password = String(process.argv[2] || "").trim();
  if (password.length < 8) {
    console.error("Usage: npx tsx scripts/reset-platform-admin-password.ts \"YourNewPassword\"");
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const hash = await bcrypt.hash(password, 10);
    const user = await prisma.user.findUnique({
      where: { email: PLATFORM_ADMIN_EMAIL },
      select: { id: true },
    });
    if (!user) {
      const school = await prisma.school.findFirst({
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      if (!school) {
        console.error("No school found — cannot create platform admin.");
        process.exit(1);
      }
      await prisma.user.create({
        data: {
          schoolId: school.id,
          email: PLATFORM_ADMIN_EMAIL,
          name: "AMPM Flow administrator",
          role: "ADMINISTRATOR",
          passwordHash: hash,
          active: true,
        },
      });
      console.log(`Created ${PLATFORM_ADMIN_EMAIL} with the new password.`);
    } else {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: hash,
          active: true,
          role: "ADMINISTRATOR",
        },
      });
      console.log(`Updated password for ${PLATFORM_ADMIN_EMAIL}.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
