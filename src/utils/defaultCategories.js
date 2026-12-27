const prisma = require('../config/db');
const { runWithSystemContext } = require('../utils/rlsContext');

const DEFAULT_CATEGORIES = [
  { name: 'Food', icon: 'Utensils', color: '#10B981' },
  { name: 'Dairy Products', icon: 'Milk', color: '#3B82F6' },
  { name: 'Fruits and Vegetables', icon: 'Apple', color: '#22C55E' },
  { name: 'Beverages', icon: 'Coffee', color: '#F59E0B' },
  { name: 'Medicines', icon: 'Pill', color: '#EF4444' },
  { name: 'Cosmetics', icon: 'Sparkles', color: '#EC4899' },
  { name: 'Skincare', icon: 'Heart', color: '#F43F5E' },
  { name: 'Personal Care', icon: 'Smile', color: '#8B5CF6' },
  { name: 'Household Products', icon: 'Home', color: '#6366F1' },
  { name: 'Cleaning Products', icon: 'Sparkle', color: '#06B6D4' },
  { name: 'Baby Products', icon: 'Baby', color: '#A855F7' },
  { name: 'Other', icon: 'Package', color: '#64748B' },
  { name: 'Face Care', icon: 'Sparkles', color: '#EC4899' },
  { name: 'Hair Care', icon: 'Smile', color: '#8B5CF6' },
  { name: 'Body Care', icon: 'Heart', color: '#F43F5E' },
  { name: 'Oral Care', icon: 'Smile', color: '#06B6D4' },
  { name: 'Hygiene', icon: 'Sparkle', color: '#14B8A6' },
  { name: 'Bakery', icon: 'Utensils', color: '#F59E0B' },
  { name: 'Grocery', icon: 'Package', color: '#10B981' }
];

/**
 * Ensures all default categories exist in the database.
 */
async function ensureDefaultCategories() {
  return runWithSystemContext('seed_default_categories', async () => {
    const existingDefaults = await prisma.category.findMany({
      where: { isDefault: true },
      select: { name: true }
    });

    const existingNames = new Set(existingDefaults.map((c) => c.name.toLowerCase()));
    const missing = DEFAULT_CATEGORIES.filter((c) => !existingNames.has(c.name.toLowerCase()));

    if (missing.length > 0) {
      await prisma.category.createMany({
        data: missing.map((cat) => ({
          name: cat.name,
          icon: cat.icon,
          color: cat.color,
          isDefault: true
        }))
      });
    }
  });
}

/**
 * Resolves and validates a category for the authenticated user.
 * Ensures the category is either a default category or belongs to userId.
 */
async function resolveValidCategoryForUser(userId, categoryId, categoryName) {
  const parsedId = parseInt(categoryId, 10);

  if (!isNaN(parsedId)) {
    let found = await prisma.category.findFirst({
      where: {
        id: parsedId,
        OR: [{ isDefault: true }, { userId }]
      }
    });

    if (found) {
      // If frontend sent a fallback category ID alongside an explicit categoryName that differs,
      // prefer the user/default category matching categoryName so selections never mismatch.
      if (
        categoryName &&
        typeof categoryName === 'string' &&
        categoryName.trim() &&
        found.name.trim().toLowerCase() !== categoryName.trim().toLowerCase()
      ) {
        const byExplicitName = await prisma.category.findFirst({
          where: {
            name: { equals: categoryName.trim(), mode: 'insensitive' },
            OR: [{ isDefault: true }, { userId }]
          }
        });
        if (byExplicitName) return { category: byExplicitName };
      }
      return { category: found };
    }

    // Ensure default categories are seeded in case the table was empty
    await ensureDefaultCategories();

    found = await prisma.category.findFirst({
      where: {
        id: parsedId,
        OR: [{ isDefault: true }, { userId }]
      }
    });

    if (found) return { category: found };

    // Check if the ID belongs to another user (unauthorized)
    const otherUserCategory = await prisma.category.findUnique({
      where: { id: parsedId },
      select: { id: true }
    });
    if (otherUserCategory) {
      return { error: 'Selected category does not belong to your account.' };
    }
  } else {
    await ensureDefaultCategories();
  }

  // Fallback by explicit categoryName if provided
  if (categoryName && typeof categoryName === 'string' && categoryName.trim()) {
    const byName = await prisma.category.findFirst({
      where: {
        name: { equals: categoryName.trim(), mode: 'insensitive' },
        OR: [{ isDefault: true }, { userId }]
      }
    });
    if (byName) return { category: byName };
  }

  // Fallback for frontend default-category index (1..12) when DB IDs differ
  if (!isNaN(parsedId) && parsedId >= 1 && parsedId <= DEFAULT_CATEGORIES.length) {
    const defaultName = DEFAULT_CATEGORIES[parsedId - 1].name;
    const byDefaultName = await prisma.category.findFirst({
      where: {
        name: { equals: defaultName, mode: 'insensitive' },
        isDefault: true
      }
    });
    if (byDefaultName) return { category: byDefaultName };
  }

  return { error: 'Selected category does not exist. Please choose a valid category.' };
}

module.exports = {
  DEFAULT_CATEGORIES,
  ensureDefaultCategories,
  resolveValidCategoryForUser
};
