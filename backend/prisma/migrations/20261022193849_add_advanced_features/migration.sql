-- AlterTable
ALTER TABLE `bookings_table` MODIFY `status` ENUM('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'NO_SHOW') NOT NULL DEFAULT 'PENDING_PAYMENT';

-- AlterTable
ALTER TABLE `facilities_data` ADD COLUMN `announcementAr` TEXT NULL,
    ADD COLUMN `hoursPlayed` DOUBLE NOT NULL DEFAULT 0,
    ADD COLUMN `maintenanceLimit` DOUBLE NOT NULL DEFAULT 50,
    ADD COLUMN `nameAr` VARCHAR(191) NULL,
    ADD COLUMN `peakSurcharge` DECIMAL(10, 2) NOT NULL DEFAULT 50.00,
    ADD COLUMN `rulesAr` TEXT NULL,
    ADD COLUMN `venueState` ENUM('OPEN', 'EXAM_HALL', 'TOURNAMENT', 'MAINTENANCE') NOT NULL DEFAULT 'OPEN';

-- AlterTable
ALTER TABLE `schedules_table` ADD COLUMN `blockReason` VARCHAR(191) NULL,
    ADD COLUMN `durationHrs` DOUBLE NOT NULL DEFAULT 1.5;

-- AlterTable
ALTER TABLE `transactions_table` ADD COLUMN `maintenanceFundCut` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `netFacilityRevenue` DECIMAL(10, 2) NOT NULL DEFAULT 0.00;

-- AlterTable
ALTER TABLE `users_table` ADD COLUMN `bannedUntil` DATETIME(3) NULL,
    ADD COLUMN `discountCode` VARCHAR(191) NULL,
    ADD COLUMN `lastBookingAt` DATETIME(3) NULL,
    ADD COLUMN `penaltyFee` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN `preferredLang` VARCHAR(191) NOT NULL DEFAULT 'en',
    ADD COLUMN `universityCredit` DECIMAL(10, 2) NOT NULL DEFAULT 500.00;

-- CreateTable
CREATE TABLE `staff_tasks_table` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `facilityId` INTEGER NOT NULL,
    `bookingId` INTEGER NULL,
    `taskType` ENUM('PREP', 'CLEAN_UP', 'MAINTENANCE_INSPECTION', 'EMERGENCY_SOS') NOT NULL,
    `description` TEXT NOT NULL,
    `isResolved` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `waitlist_table` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `scheduleId` INTEGER NOT NULL,
    `notified` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `staff_tasks_table` ADD CONSTRAINT `staff_tasks_table_facilityId_fkey` FOREIGN KEY (`facilityId`) REFERENCES `facilities_data`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `staff_tasks_table` ADD CONSTRAINT `staff_tasks_table_bookingId_fkey` FOREIGN KEY (`bookingId`) REFERENCES `bookings_table`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `waitlist_table` ADD CONSTRAINT `waitlist_table_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users_table`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `waitlist_table` ADD CONSTRAINT `waitlist_table_scheduleId_fkey` FOREIGN KEY (`scheduleId`) REFERENCES `schedules_table`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
