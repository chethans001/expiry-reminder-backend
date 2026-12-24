const prisma = require('../config/db');
const { calculateExpiry } = require('../utils/calculateExpiry');

// 1. Dashboard Statistics & Personal Overview
exports.getDashboardOverview = async (req, res) => {
  try {
    const userId = req.user.id;

    // Fetch minimal fields for overview + top 5 recently added items in parallel
    const [items, recentRows] = await Promise.all([
      prisma.product.findMany({
        where: { userId, isDeleted: false },
        select: {
          id: true,
          name: true,
          expiryDate: true,
          storageLocation: true,
          isFavorite: true,
          imageUrl: true,
          quantity: true,
          unit: true,
          brand: true,
          categoryId: true,
          category: {
            select: {
              id: true,
              name: true,
              color: true,
              icon: true
            }
          }
        },
        orderBy: { expiryDate: 'asc' }
      }),
      prisma.product.findMany({
        where: { userId, isDeleted: false },
        include: { category: true },
        orderBy: { createdAt: 'desc' },
        take: 5
      })
    ]);

    // Single-pass aggregation across all active items
    let safeItems = 0;
    let expiringSoon = 0;
    let expiringToday = 0;
    let expiredItems = 0;
    let favoriteItems = 0;
    let expiringThisWeek = 0;
    let expiringThisMonth = 0;
    let oneToSevenDays = 0;
    let eightToThirtyDays = 0;

    const categoryMap = {};
    const locationMap = {};
    const upcomingReminders = [];
    const urgentAlerts = [];

    for (const item of items) {
      const expiryInfo = calculateExpiry(item.expiryDate);
      const { status, daysRemaining } = expiryInfo;

      if (status === 'Safe') safeItems += 1;
      else if (status === 'Expiring Soon') expiringSoon += 1;
      else if (status === 'Expiring Today') expiringToday += 1;
      else if (status === 'Expired') expiredItems += 1;

      if (item.isFavorite) favoriteItems += 1;
      if (daysRemaining >= 0 && daysRemaining <= 7) expiringThisWeek += 1;
      if (daysRemaining >= 0 && daysRemaining <= 30) expiringThisMonth += 1;
      if (daysRemaining >= 1 && daysRemaining <= 7) oneToSevenDays += 1;
      else if (daysRemaining >= 8 && daysRemaining <= 30) eightToThirtyDays += 1;

      const catName = item.category?.name || 'Other';
      if (!categoryMap[catName]) {
        categoryMap[catName] = {
          name: catName,
          count: 0,
          color: item.category?.color || '#6366F1',
          icon: item.category?.icon || 'Tag'
        };
      }
      categoryMap[catName].count += 1;

      const loc = item.storageLocation || 'Other';
      locationMap[loc] = (locationMap[loc] || 0) + 1;

      if (daysRemaining >= 0 && upcomingReminders.length < 6) {
        upcomingReminders.push({ ...item, ...expiryInfo });
      }
      if (daysRemaining <= 0) {
        urgentAlerts.push({ ...item, ...expiryInfo });
      }
    }

    const totalItems = items.length;
    const categoryBreakdown = Object.values(categoryMap).sort((a, b) => b.count - a.count);
    const locationBreakdown = Object.entries(locationMap)
      .map(([location, count]) => ({ location, count }))
      .sort((a, b) => b.count - a.count);

    const distribution = [
      { name: 'Expired', count: expiredItems, color: '#f43f5e' },
      { name: 'Expiring Today', count: expiringToday, color: '#f59e0b' },
      { name: '1-7 Days', count: oneToSevenDays, color: '#fb923c' },
      { name: '8-30 Days', count: eightToThirtyDays, color: '#818cf8' },
      { name: 'Safe (30+ Days)', count: safeItems, color: '#10b981' }
    ];

    const recentlyAdded = recentRows.map(item => ({
      ...item,
      ...calculateExpiry(item.expiryDate)
    }));

    return res.json({
      success: true,
      stats: {
        totalItems,
        safeItems,
        expiringSoon,
        expiringToday,
        expiredItems,
        expiringThisWeek,
        expiringThisMonth,
        favoriteItems
      },
      distribution,
      categoryBreakdown,
      locationBreakdown,
      upcomingReminders,
      recentlyAdded,
      urgentAlerts
    });
  } catch (error) {
    console.error('Dashboard overview error:', error);
    return res.status(500).json({ success: false, message: 'Failed to generate overview statistics.' });
  }
};

// 2. Comprehensive Personal Report Data
exports.getReportData = async (req, res) => {
  try {
    const userId = req.user.id;

    const items = await prisma.product.findMany({
      where: { userId, isDeleted: false },
      include: { category: true },
      orderBy: { expiryDate: 'asc' }
    });

    const enriched = items.map(item => ({
      ...item,
      ...calculateExpiry(item.expiryDate)
    }));

    const thisWeek = enriched.filter(i => i.daysRemaining >= 0 && i.daysRemaining <= 7);
    const thisMonth = enriched.filter(i => i.daysRemaining >= 0 && i.daysRemaining <= 30);
    const expired = enriched.filter(i => i.daysRemaining < 0);
    const safe = enriched.filter(i => i.daysRemaining > 30);

    return res.json({
      success: true,
      summary: {
        total: enriched.length,
        expiringThisWeekCount: thisWeek.length,
        expiringThisMonthCount: thisMonth.length,
        expiredCount: expired.length,
        safeCount: safe.length
      },
      items: enriched,
      thisWeek,
      thisMonth,
      expired
    });
  } catch (error) {
    console.error('Report data error:', error);
    return res.status(500).json({ success: false, message: 'Failed to generate report.' });
  }
};

// 3. Export CSV Data
exports.exportCSV = async (req, res) => {
  try {
    const userId = req.user.id;

    const items = await prisma.product.findMany({
      where: { userId, isDeleted: false },
      include: { category: true },
      orderBy: { expiryDate: 'asc' }
    });

    const enriched = items.map(item => ({
      ...item,
      ...calculateExpiry(item.expiryDate)
    }));

    // Build CSV string
    const headers = [
      'Item Name',
      'Category',
      'Brand',
      'Quantity',
      'Unit',
      'Storage Location',
      'Expiry Date',
      'Days Remaining',
      'Status',
      'Purchase Date',
      'Notes'
    ];

    const escapeCsv = (str) => {
      if (!str) return '""';
      const clean = String(str).replace(/"/g, '""');
      return `"${clean}"`;
    };

    const rows = enriched.map(i => [
      escapeCsv(i.name),
      escapeCsv(i.category?.name || 'Uncategorized'),
      escapeCsv(i.brand || ''),
      i.quantity,
      escapeCsv(i.unit),
      escapeCsv(i.storageLocation),
      escapeCsv(new Date(i.expiryDate).toISOString().split('T')[0]),
      i.daysRemaining,
      escapeCsv(i.status),
      escapeCsv(i.purchaseDate ? new Date(i.purchaseDate).toISOString().split('T')[0] : ''),
      escapeCsv(i.notes || '')
    ].join(','));

    const csvContent = [headers.join(','), ...rows].join('\r\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="my_expiry_items.csv"');
    return res.send(csvContent);
  } catch (error) {
    console.error('Export CSV error:', error);
    return res.status(500).json({ success: false, message: 'Failed to export CSV.' });
  }
};
