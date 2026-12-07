-- CreateEnum
CREATE TYPE "VozidloZavadaStav" AS ENUM ('OTEVRENA', 'VYRESENA');

-- AlterTable
ALTER TABLE "vozidla" ADD COLUMN     "dalnicniZnamkaDo" DATE,
ADD COLUMN     "havarijniDo" DATE,
ADD COLUMN     "pojisteniDo" DATE,
ADD COLUMN     "rokVyroby" INTEGER,
ADD COLUMN     "servisDo" DATE,
ADD COLUMN     "servisKm" INTEGER,
ADD COLUMN     "stavKm" INTEGER,
ADD COLUMN     "stavKmDatum" TIMESTAMP(3),
ADD COLUMN     "stkDo" DATE,
ADD COLUMN     "vin" TEXT;

-- CreateTable
CREATE TABLE "vozidlo_km" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "vozidloId" TEXT NOT NULL,
    "km" INTEGER NOT NULL,
    "zadalId" TEXT,
    "vytvoreno" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vozidlo_km_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vozidlo_zavady" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "vozidloId" TEXT NOT NULL,
    "popis" TEXT NOT NULL,
    "fotoUrl" TEXT,
    "km" INTEGER,
    "stav" "VozidloZavadaStav" NOT NULL DEFAULT 'OTEVRENA',
    "nahlasilId" TEXT,
    "vyresilId" TEXT,
    "reseni" TEXT,
    "vyreseno" TIMESTAMP(3),
    "vytvoreno" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vozidlo_zavady_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vozidlo_km_orgId_vozidloId_vytvoreno_idx" ON "vozidlo_km"("orgId", "vozidloId", "vytvoreno");

-- CreateIndex
CREATE INDEX "vozidlo_zavady_orgId_vozidloId_stav_idx" ON "vozidlo_zavady"("orgId", "vozidloId", "stav");

-- AddForeignKey
ALTER TABLE "vozidlo_km" ADD CONSTRAINT "vozidlo_km_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vozidlo_km" ADD CONSTRAINT "vozidlo_km_vozidloId_fkey" FOREIGN KEY ("vozidloId") REFERENCES "vozidla"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vozidlo_km" ADD CONSTRAINT "vozidlo_km_zadalId_fkey" FOREIGN KEY ("zadalId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vozidlo_zavady" ADD CONSTRAINT "vozidlo_zavady_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vozidlo_zavady" ADD CONSTRAINT "vozidlo_zavady_vozidloId_fkey" FOREIGN KEY ("vozidloId") REFERENCES "vozidla"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vozidlo_zavady" ADD CONSTRAINT "vozidlo_zavady_nahlasilId_fkey" FOREIGN KEY ("nahlasilId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vozidlo_zavady" ADD CONSTRAINT "vozidlo_zavady_vyresilId_fkey" FOREIGN KEY ("vyresilId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

