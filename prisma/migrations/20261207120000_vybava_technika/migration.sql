-- CreateEnum
CREATE TYPE "PrevodkaTyp" AS ENUM ('NALOZENI', 'VRACENI', 'ZADOST');

-- CreateEnum
CREATE TYPE "PrevodkaStav" AS ENUM ('ZADOST', 'ODESLANO', 'VYDANO', 'PRIJATO', 'ZAMITNUTO');

-- CreateEnum
CREATE TYPE "InventuraStav" AS ENUM ('ODESLANA', 'SCHVALENA', 'VRACENA');

-- CreateEnum
CREATE TYPE "InventuraDuvod" AS ENUM ('ZTRATA', 'DROBNY_MATERIAL', 'POSKOZENI', 'JINE');

-- CreateEnum
CREATE TYPE "NaradiVlastnik" AS ENUM ('FIRMA', 'TECHNIK');

-- CreateEnum
CREATE TYPE "NaradiStav" AS ENUM ('OK', 'V_OPRAVE', 'ZTRACENO', 'VYRAZENO');

-- CreateEnum
CREATE TYPE "NaradiProtokolTyp" AS ENUM ('PREDANI', 'VRACENI', 'PREVOD');

-- CreateEnum
CREATE TYPE "NaradiProtokolStav" AS ENUM ('CEKA_NA_PODPIS', 'PODEPSANO', 'ZRUSENO');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SkladPohybTyp" ADD VALUE 'PREVOD_VYDEJ';
ALTER TYPE "SkladPohybTyp" ADD VALUE 'PREVOD_PRIJEM';

-- AlterTable
ALTER TABLE "predavak_polozky" ADD COLUMN     "productId" TEXT,
ADD COLUMN     "vozidloId" TEXT;

-- AlterTable
ALTER TABLE "sklad_pohyby" ADD COLUMN     "inventuraId" TEXT,
ADD COLUMN     "predavakPolozkaId" TEXT,
ADD COLUMN     "prevodkaId" TEXT,
ADD COLUMN     "vozidloId" TEXT;

-- CreateTable
CREATE TABLE "vozidla" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "nazev" TEXT NOT NULL,
    "spz" TEXT,
    "ridicId" TEXT,
    "aktivni" BOOLEAN NOT NULL DEFAULT true,
    "poznamka" TEXT,
    "vytvoreno" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vozidla_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prevodky" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "cislo" TEXT NOT NULL,
    "typ" "PrevodkaTyp" NOT NULL,
    "stav" "PrevodkaStav" NOT NULL,
    "zdrojVozidloId" TEXT,
    "cilVozidloId" TEXT,
    "poznamka" TEXT,
    "duvodZamitnuti" TEXT,
    "vytvorilId" TEXT NOT NULL,
    "vyridilId" TEXT,
    "vyrizeno" TIMESTAMP(3),
    "vytvoreno" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prevodky_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prevodka_polozky" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "prevodkaId" TEXT NOT NULL,
    "productId" TEXT,
    "nazev" TEXT NOT NULL,
    "mnozstvi" DECIMAL(12,3) NOT NULL,
    "jednotka" TEXT NOT NULL DEFAULT 'ks',
    "poradi" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "prevodka_polozky_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sklad_inventury" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "vozidloId" TEXT NOT NULL,
    "stav" "InventuraStav" NOT NULL DEFAULT 'ODESLANA',
    "poznamka" TEXT,
    "provedlId" TEXT NOT NULL,
    "schvalilId" TEXT,
    "schvaleno" TIMESTAMP(3),
    "vytvoreno" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sklad_inventury_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sklad_inventura_polozky" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "inventuraId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "nazev" TEXT NOT NULL,
    "jednotka" TEXT NOT NULL DEFAULT 'ks',
    "ocekavano" DECIMAL(12,3) NOT NULL,
    "skutecnost" DECIMAL(12,3) NOT NULL,
    "duvod" "InventuraDuvod",
    "poznamka" TEXT,

    CONSTRAINT "sklad_inventura_polozky_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "naradi" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "nazev" TEXT NOT NULL,
    "kategorie" TEXT,
    "vyrobce" TEXT,
    "model" TEXT,
    "vyrobniCislo" TEXT,
    "inventarniCislo" TEXT,
    "fotoUrl" TEXT,
    "porizeno" TIMESTAMP(3),
    "porizovaciCena" DECIMAL(12,2),
    "vlastnik" "NaradiVlastnik" NOT NULL DEFAULT 'FIRMA',
    "drzitelId" TEXT,
    "stav" "NaradiStav" NOT NULL DEFAULT 'OK',
    "revizeDo" TIMESTAMP(3),
    "revizeInterval" INTEGER,
    "poznamka" TEXT,
    "vytvoreno" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "naradi_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "naradi_protokoly" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "cislo" TEXT NOT NULL,
    "typ" "NaradiProtokolTyp" NOT NULL,
    "stav" "NaradiProtokolStav" NOT NULL DEFAULT 'CEKA_NA_PODPIS',
    "odUserId" TEXT,
    "komuUserId" TEXT,
    "poznamka" TEXT,
    "podpisSvg" TEXT,
    "podepsal" TEXT,
    "podepsano" TIMESTAMP(3),
    "vytvorilId" TEXT NOT NULL,
    "vytvoreno" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "naradi_protokoly_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "naradi_protokol_polozky" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "protokolId" TEXT NOT NULL,
    "naradiId" TEXT NOT NULL,
    "nazev" TEXT NOT NULL,
    "vyrobniCislo" TEXT,
    "inventarniCislo" TEXT,

    CONSTRAINT "naradi_protokol_polozky_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vozidla_orgId_aktivni_idx" ON "vozidla"("orgId", "aktivni");

-- CreateIndex
CREATE INDEX "vozidla_orgId_ridicId_idx" ON "vozidla"("orgId", "ridicId");

-- CreateIndex
CREATE INDEX "prevodky_orgId_stav_idx" ON "prevodky"("orgId", "stav");

-- CreateIndex
CREATE UNIQUE INDEX "prevodky_orgId_cislo_key" ON "prevodky"("orgId", "cislo");

-- CreateIndex
CREATE INDEX "prevodka_polozky_orgId_prevodkaId_idx" ON "prevodka_polozky"("orgId", "prevodkaId");

-- CreateIndex
CREATE INDEX "sklad_inventury_orgId_stav_idx" ON "sklad_inventury"("orgId", "stav");

-- CreateIndex
CREATE INDEX "sklad_inventura_polozky_orgId_inventuraId_idx" ON "sklad_inventura_polozky"("orgId", "inventuraId");

-- CreateIndex
CREATE INDEX "naradi_orgId_drzitelId_idx" ON "naradi"("orgId", "drzitelId");

-- CreateIndex
CREATE INDEX "naradi_orgId_revizeDo_idx" ON "naradi"("orgId", "revizeDo");

-- CreateIndex
CREATE INDEX "naradi_protokoly_orgId_stav_idx" ON "naradi_protokoly"("orgId", "stav");

-- CreateIndex
CREATE UNIQUE INDEX "naradi_protokoly_orgId_cislo_key" ON "naradi_protokoly"("orgId", "cislo");

-- CreateIndex
CREATE INDEX "naradi_protokol_polozky_orgId_protokolId_idx" ON "naradi_protokol_polozky"("orgId", "protokolId");

-- CreateIndex
CREATE INDEX "sklad_pohyby_orgId_vozidloId_idx" ON "sklad_pohyby"("orgId", "vozidloId");

-- AddForeignKey
ALTER TABLE "sklad_pohyby" ADD CONSTRAINT "sklad_pohyby_vozidloId_fkey" FOREIGN KEY ("vozidloId") REFERENCES "vozidla"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_pohyby" ADD CONSTRAINT "sklad_pohyby_prevodkaId_fkey" FOREIGN KEY ("prevodkaId") REFERENCES "prevodky"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_pohyby" ADD CONSTRAINT "sklad_pohyby_inventuraId_fkey" FOREIGN KEY ("inventuraId") REFERENCES "sklad_inventury"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_pohyby" ADD CONSTRAINT "sklad_pohyby_predavakPolozkaId_fkey" FOREIGN KEY ("predavakPolozkaId") REFERENCES "predavak_polozky"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predavak_polozky" ADD CONSTRAINT "predavak_polozky_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predavak_polozky" ADD CONSTRAINT "predavak_polozky_vozidloId_fkey" FOREIGN KEY ("vozidloId") REFERENCES "vozidla"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vozidla" ADD CONSTRAINT "vozidla_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vozidla" ADD CONSTRAINT "vozidla_ridicId_fkey" FOREIGN KEY ("ridicId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prevodky" ADD CONSTRAINT "prevodky_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prevodky" ADD CONSTRAINT "prevodky_zdrojVozidloId_fkey" FOREIGN KEY ("zdrojVozidloId") REFERENCES "vozidla"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prevodky" ADD CONSTRAINT "prevodky_cilVozidloId_fkey" FOREIGN KEY ("cilVozidloId") REFERENCES "vozidla"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prevodky" ADD CONSTRAINT "prevodky_vytvorilId_fkey" FOREIGN KEY ("vytvorilId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prevodky" ADD CONSTRAINT "prevodky_vyridilId_fkey" FOREIGN KEY ("vyridilId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prevodka_polozky" ADD CONSTRAINT "prevodka_polozky_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prevodka_polozky" ADD CONSTRAINT "prevodka_polozky_prevodkaId_fkey" FOREIGN KEY ("prevodkaId") REFERENCES "prevodky"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prevodka_polozky" ADD CONSTRAINT "prevodka_polozky_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_inventury" ADD CONSTRAINT "sklad_inventury_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_inventury" ADD CONSTRAINT "sklad_inventury_vozidloId_fkey" FOREIGN KEY ("vozidloId") REFERENCES "vozidla"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_inventury" ADD CONSTRAINT "sklad_inventury_provedlId_fkey" FOREIGN KEY ("provedlId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_inventury" ADD CONSTRAINT "sklad_inventury_schvalilId_fkey" FOREIGN KEY ("schvalilId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_inventura_polozky" ADD CONSTRAINT "sklad_inventura_polozky_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_inventura_polozky" ADD CONSTRAINT "sklad_inventura_polozky_inventuraId_fkey" FOREIGN KEY ("inventuraId") REFERENCES "sklad_inventury"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sklad_inventura_polozky" ADD CONSTRAINT "sklad_inventura_polozky_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi" ADD CONSTRAINT "naradi_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi" ADD CONSTRAINT "naradi_drzitelId_fkey" FOREIGN KEY ("drzitelId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi_protokoly" ADD CONSTRAINT "naradi_protokoly_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi_protokoly" ADD CONSTRAINT "naradi_protokoly_odUserId_fkey" FOREIGN KEY ("odUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi_protokoly" ADD CONSTRAINT "naradi_protokoly_komuUserId_fkey" FOREIGN KEY ("komuUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi_protokoly" ADD CONSTRAINT "naradi_protokoly_vytvorilId_fkey" FOREIGN KEY ("vytvorilId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi_protokol_polozky" ADD CONSTRAINT "naradi_protokol_polozky_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi_protokol_polozky" ADD CONSTRAINT "naradi_protokol_polozky_protokolId_fkey" FOREIGN KEY ("protokolId") REFERENCES "naradi_protokoly"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "naradi_protokol_polozky" ADD CONSTRAINT "naradi_protokol_polozky_naradiId_fkey" FOREIGN KEY ("naradiId") REFERENCES "naradi"("id") ON DELETE CASCADE ON UPDATE CASCADE;

