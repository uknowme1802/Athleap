-- The site was renamed from Looma to Athleap: update the first-party seller and the seeded admin's name.
UPDATE "Seller" SET "slug" = 'athleap', "businessName" = 'Athleap' WHERE "slug" = 'looma' AND "isLooma" = true;
UPDATE "User" SET "name" = 'Athleap Admin' WHERE "name" = 'Looma Admin';
