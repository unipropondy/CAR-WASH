import React, { useState, useEffect, useRef } from 'react';
import { 
  View, 
  StyleSheet, 
  ScrollView, 
  Platform, 
  Modal, 
  Text, 
  TouchableOpacity, 
  Alert,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { PosSidebar, PosNavTab } from '../components/PosSidebar';
import { CashDrawerScreen } from './CashDrawerScreen';
import { openCashDrawerApi } from '../../../services/cashDrawerApi';
import { PosTopNavbar } from '../components/PosTopNavbar';
import { OrderQueueTable, FilterTabKey } from '../components/OrderQueueTable';
import { BayOverviewCards } from '../components/BayOverviewCards';
import { PosSettingsView } from '../components/PosSettingsView';
import { BayMasterManagementView } from '../components/BayMasterManagementView';
import { PosReportsView } from '../components/PosReportsView';
import { SettlementScreen } from './SettlementScreen';
import { PosCustomerHistoryView } from '../components/PosCustomerHistoryView';
import { PosDealerManagementView } from '../components/PosDealerManagementView';
import { BusinessDayHistoryView } from '../components/BusinessDayHistoryView';
import { PaymentModal } from '../components/PaymentModal';
import { AddServiceModal } from '../components/AddServiceModal';
import { SimpleDayModal } from '../../dayManagement/components/SimpleDayModal';
import { useDayManagementStore } from '../../dayManagement/store/dayManagementStore';
import { INITIAL_BAYS } from '../../../data/mockData';
import { PosOrder, WashingBay, PaymentStatus, PaymentMethodType } from '../../../types/pos.types';
import { 
  fetchCarWashOrders, 
  updateOrderPayment, 
  updateOrderStatus, 
  fetchCarWashOrderHistory, 
  fetchOrderAddons,
  OrderAddonsSummary,
  fetchBayMasterList,
  assignBayMaster,
  releaseBayMaster,
  updateBayMasterStatus,
  BayMasterRecord,
  ApiOrder, 
  OrderStatusHistoryItem 
} from '../../../services/carwashOrderApi';
import {
  HelpRequestItem,
  fetchActiveHelpRequests,
  resolveHelpRequest,
  subscribeToHelpRequests,
  subscribeToHelpResolved,
  getStoredPendingRequests,
  playNotificationChime,
} from '../../../services/helpNotificationService';
import { formatSgDate, formatSgTime, formatSgDateTime, getDbTime } from '../../../services/timeService';
import {
  subscribeToKioskOrders,
  playOrderAlertSound,
  KioskOrderNotification,
} from '../../../services/kioskOrderNotificationService';
import { fetchVehicleTypes } from '../../../services/vehicleApi';
import { VehicleOption } from '../../kiosk/types/kiosk.types';
import { Ionicons } from '@expo/vector-icons';
import { RED_BAY_COLORS } from '../../../theme/colors';
import { makeShadow } from '../../../theme/shadows';

interface PosDashboardScreenProps {
  onSwitchToKiosk?: () => void;
  currentMode?: 'POS' | 'KIOSK';
  onSwitchMode?: (mode: 'POS' | 'KIOSK') => void;
  cashierName?: string;
  onLogout?: () => void;
  currentTab?: PosNavTab;
  onTabChange?: (tab: PosNavTab) => void;
}

export const PosDashboardScreen: React.FC<PosDashboardScreenProps> = ({ 
  onSwitchToKiosk,
  currentMode = 'POS',
  onSwitchMode,
  cashierName = 'John Doe',
  onLogout,
  currentTab = 'ORDERS',
  onTabChange,
}) => {
  const { width, height } = useWindowDimensions();
  const isMobile = width < 768;
  const isTablet = width >= 768 && width < 1024;

  const [activeTab, setActiveTab] = useState<PosNavTab>(currentTab);

  useEffect(() => {
    if (currentTab) {
      setActiveTab(currentTab);
    }
  }, [currentTab]);

  const handleSelectTab = (tab: PosNavTab) => {
    setActiveTab(tab);
    onTabChange?.(tab);
  };
  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [bays, setBays] = useState<WashingBay[]>(INITIAL_BAYS);
  const [rawBayMaster, setRawBayMaster] = useState<BayMasterRecord[]>([]);
  const [vehicleTypes, setVehicleTypes] = useState<VehicleOption[]>([]);
  const [loadingOrders, setLoadingOrders] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [orderTableFilter, setOrderTableFilter] = useState<FilterTabKey>('ALL');
  const [addServiceModalVisible, setAddServiceModalVisible] = useState(false);
  const [selectedOrderForAddService, setSelectedOrderForAddService] = useState<PosOrder | null>(null);
  const [addServiceModalMode, setAddServiceModalMode] = useState<'SELECT' | 'SETTLE_PENDING'>('SELECT');
  const [pendingCloseAfterAddons, setPendingCloseAfterAddons] = useState<PosOrder | null>(null);
  const [viewOrderAddonsSummary, setViewOrderAddonsSummary] = useState<OrderAddonsSummary | null>(null);
  const [ordersWithNewAddons, setOrdersWithNewAddons] = useState<Record<number, boolean>>({});
  const mainScrollRef = useRef<ScrollView>(null);
  const bayOverviewYRef = useRef<number>(0);

  const handleShowAllOrders = () => {
    if (activeTab !== 'ORDERS') {
      handleSelectTab('ORDERS');
    }
    setOrderTableFilter('ALL');
    mainScrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  const handleScrollToBays = () => {
    if (activeTab !== 'ORDERS') {
      handleSelectTab('ORDERS');
    }
    setTimeout(() => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const el = document.getElementById('pos-bay-overview-section');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
      }
      mainScrollRef.current?.scrollToEnd({ animated: true });
    }, 60);
  };

  const handleShowClosedOrders = () => {
    if (activeTab !== 'ORDERS') {
      handleSelectTab('ORDERS');
    }
    setOrderTableFilter('CLOSED');
  };

  const handleShowSalesReport = () => {
    handleSelectTab('REPORTS');
  };
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [customerRefreshTrigger, setCustomerRefreshTrigger] = useState<number>(0);
  const [historyRefreshTrigger, setHistoryRefreshTrigger] = useState<number>(0);
  const [reportsRefreshTrigger, setReportsRefreshTrigger] = useState<number>(0);
  const [isReportsFilterOpen, setIsReportsFilterOpen] = useState<boolean>(false);
  const [isReportsDownloadModalOpen, setIsReportsDownloadModalOpen] = useState<boolean>(false);
  const [isReportsUserPickerOpen, setIsReportsUserPickerOpen] = useState<boolean>(false);
  const [reportsUserMeta, setReportsUserMeta] = useState<{ label: string; isAll: boolean; canSwitch: boolean }>({
    label: 'All Users',
    isAll: true,
    canSwitch: true,
  });

  // Business Day Store & History Selection State
  const isDayOpen = useDayManagementStore((state) => state.isOpen);
  const activeDayId = useDayManagementStore((state) => state.activeDayId);
  const activeBusinessDate = useDayManagementStore((state) => state.businessDate);
  const activeDay = useDayManagementStore((state) => state.activeDay);
  const [selectedHistoryDay, setSelectedHistoryDay] = useState<any | null>(null);

  // Modal States
  const [assignModalVisible, setAssignModalVisible] = useState(false);
  const [selectedOrderForAssign, setSelectedOrderForAssign] = useState<PosOrder | null>(null);
  const [selectedBayToAssign, setSelectedBayToAssign] = useState<string | null>(null);
  const [isAssigning, setIsAssigning] = useState<boolean>(false);

  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [selectedOrderForView, setSelectedOrderForView] = useState<PosOrder | null>(null);

  // Payment Modal State (YeahPay & Cash)
  const [paymentModalVisible, setPaymentModalVisible] = useState(false);
  const [selectedOrderForPayment, setSelectedOrderForPayment] = useState<PosOrder | null>(null);

  // Custom Cancel Order Confirmation Modal State
  const [cancelConfirmModalVisible, setCancelConfirmModalVisible] = useState(false);
  const [orderToCancel, setOrderToCancel] = useState<PosOrder | null>(null);
  const [isCancellingOrder, setIsCancellingOrder] = useState<boolean>(false);

  // Notifications Modal State
  const [notificationModalVisible, setNotificationModalVisible] = useState(false);
  const [activeHelpAlerts, setActiveHelpAlerts] = useState<HelpRequestItem[]>([]);
  const [latestHelpAlert, setLatestHelpAlert] = useState<HelpRequestItem | null>(null);

  // Kiosk New Order Alert State
  const [latestOrderAlert, setLatestOrderAlert] = useState<KioskOrderNotification | null>(null);
  const knownOrderKeysRef = useRef<Set<string>>(new Set());
  const isFirstLoadRef = useRef<boolean>(true);
  const isFetchingOrdersRef = useRef<boolean>(false);
  const vehicleTypesRef = useRef<VehicleOption[]>([]);

  // History Modal State
  const [historyModalVisible, setHistoryModalVisible] = useState(false);
  const [orderHistoryList, setOrderHistoryList] = useState<OrderStatusHistoryItem[]>([]);
  const [historyOrderNo, setHistoryOrderNo] = useState<string>('');
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);

  // Convert ApiOrder to PosOrder
  const mapApiOrderToPosOrder = (api: ApiOrder, vTypes?: VehicleOption[]): PosOrder => {
    // Check if order belongs to a dealer
    const isDealer = Boolean(
      (api.dealerId) ||
      (api.customerName && (api.customerName.toUpperCase() === 'UNIPRO' || api.customerName.toUpperCase().includes('DEALER')))
    );

    const isCredit = Boolean(
      (api.payMode && api.payMode.trim().toUpperCase() === 'CREDIT') ||
      api.paymentStatus === 'CREDIT'
    );

    // Determine Pos status
    let status: any = 'IN_QUEUE';
    const isCancelled = api.statusCode === 80 || api.paymentStatus === 'CANCELLED';
    const isPaid = !isCancelled && (isCredit || api.paymentStatus === 'PAID' || (api.statusCode != null && api.statusCode >= 30 && api.statusCode !== 80));
    if (isCancelled) {
      status = 'CANCELLED';
    } else if (!isPaid && (api.statusCode === 10 || api.statusCode === 20 || api.paymentStatus === 'PENDING')) {
      status = 'IN_QUEUE'; // Pending payment
    } else if (api.statusCode === 30 || (isPaid && !api.bayId && (api.statusCode == null || api.statusCode < 50))) {
      status = 'WAITING_ASSIGN'; // Paid / Dealer Account Credit, awaiting bay
    } else if (api.statusCode === 40) {
      status = 'ASSIGNED_TO_BAY';
    } else if (api.statusCode === 50) {
      status = 'IN_SERVICE';
    } else if (api.statusCode === 60) {
      status = 'COMPLETED';
    } else if (api.statusCode === 70) {
      status = 'CLOSED';
    } else if (api.statusCode === 80) {
      status = 'CANCELLED';
    }

    const vt = api.vehicleTypeId
      ? vTypes?.find((v) => v.vehicleTypeId === api.vehicleTypeId)
      : vTypes?.find(
          (v) =>
            (v.name && api.vehicleTypeName && v.name.toLowerCase() === api.vehicleTypeName.toLowerCase()) ||
            (v.vehicleTypeCode && api.vehicleTypeCode && v.vehicleTypeCode.toLowerCase() === api.vehicleTypeCode.toLowerCase())
        );

    return {
      id: String(api.orderId),
      orderId: api.orderId,
      orderNumber: api.orderNo,
      customerName: (!api.customerName || api.customerName.trim().toLowerCase() === 'walk-in customer' || api.customerName.trim().toLowerCase() === 'walk in customer' || api.customerName.trim().toLowerCase() === 'walk-in' || api.customerName.trim().toLowerCase() === 'walk in' || api.customerName.trim().toLowerCase() === 'walkin') ? 'Walk-in' : api.customerName.trim(),
      customerMobile: api.mobileNumber,
      vehiclePlate: api.vehicleNumber,
      vehicleTypeName: api.vehicleTypeName || vt?.name,
      vehicleTypeCode: api.vehicleTypeCode || vt?.vehicleTypeCode,
      vehicleTypeId: api.vehicleTypeId || vt?.vehicleTypeId,
      vehicleCategory: api.vehicleTypeName || vt?.name,
      vehicleImageUrl: vt?.hasImage && vt?.imageUrl ? vt.imageUrl : undefined,
      hasImage: vt?.hasImage,
      serviceCategoryName: api.serviceCategoryName,
      packageId: api.packageId,
      packageName: api.packageName,
      additionalServices: api.additionalServices,
      pendingAddonAmount: api.pendingAddonAmount || 0,
      paidAddonAmount: api.paidAddonAmount || 0,
      packagePrice: api.packagePrice,
      subtotal: api.packagePrice,
      gstRate: api.gstPercent,
      gstAmount: api.gstAmount,
      originalAmount: api.originalAmount ?? api.totalAmount,
      discountAmount: api.discountAmount ?? 0,
      netAmount: api.netAmount ?? api.totalAmount,
      promoCodeId: api.promoCodeId ?? null,
      appliedPromoCode: api.appliedPromoCode ?? null,
      discountType: api.discountType ?? null,
      discountValue: api.discountValue ?? null,
      totalAmount: api.totalAmount,
      payMode: api.payMode ? api.payMode.trim() : (isCredit ? 'CREDIT' : 'CASH'),
      paymentStatus: (isCancelled ? 'CANCELLED' : (isCredit ? 'PENDING' : api.paymentStatus)) as PaymentStatus,
      statusCode: isCancelled ? 80 : api.statusCode,
      statusName: isCancelled ? 'CANCELLED' : (isCredit ? 'CREDIT' : api.statusName),
      status,
      assignedBayId: api.bayId ? String(api.bayId) : undefined,
      assignedBayName: api.bayId ? `Bay ${api.bayId}` : undefined,
      bayStatus: api.bayStatus,
      waitTime: api.waitTime,
      createdAt: (() => {
        if (!api.createdDate) return '-';
        const clean = String(api.createdDate).trim().replace('Z', '').replace(' ', 'T');
        const d = new Date(clean);
        if (isNaN(d.getTime())) return formatSgTime(api.createdDate, { hour: '2-digit', minute: '2-digit' });
        let h = d.getHours();
        const m = String(d.getMinutes()).padStart(2, '0');
        const ampm = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return `${String(h).padStart(2, '0')}:${m} ${ampm}`;
      })(),
      createdDate: api.createdDate,
      paidDate: api.paidDate,
      startedDate: api.startedDate,
      completedDate: api.completedDate,
      closedDate: api.closedDate,
      // @ts-ignore
      isDealer,
      dealerId: api.dealerId,
    };
  };

  // Map BayMaster record from dbo.BayMaster to WashingBay
  const mapBayMasterToWashingBay = (
    bm: BayMasterRecord,
    currentOrders: PosOrder[],
    vTypes?: VehicleOption[]
  ): WashingBay => {
    const bayNum = bm.bayNumber;
    const activeOrder = currentOrders.find(
      (o) =>
        o.assignedBayId === String(bayNum) &&
        (o.statusCode === 40 || o.statusCode === 50 || o.status === 'IN_SERVICE' || o.status === 'ASSIGNED_TO_BAY')
    );

    const isOccupied =
      bm.bayStatus === 'IN_SERVICE' ||
      bm.bayStatus === 'OCCUPIED' ||
      !!activeOrder;

    const vt = activeOrder?.vehicleTypeId
      ? vTypes?.find((v) => v.vehicleTypeId === activeOrder.vehicleTypeId)
      : vTypes?.find(
          (v) =>
            (v.name && activeOrder?.vehicleTypeName && v.name.toLowerCase() === activeOrder.vehicleTypeName.toLowerCase()) ||
            (v.name && activeOrder?.vehicleCategory && v.name.toLowerCase() === activeOrder.vehicleCategory.toLowerCase())
        );

    return {
      id: String(bm.bayNumber),
      bayId: bm.bayId,
      bayNumber: bm.bayNumber,
      name: bm.bayName || `BAY ${bm.bayNumber}`,
      type: (bm.bayType as any) || 'WASH',
      status: isOccupied ? 'IN_SERVICE' : ((bm.bayStatus as any) || 'AVAILABLE'),
      xSize: bm.xSize,
      ySize: bm.ySize,
      xPos: bm.xPos,
      yPos: bm.yPos,
      customerName: isOccupied
        ? bm.customerName || activeOrder?.customerName || 'In Service'
        : 'No Vehicle',
      customerMobile: (bm.customerMobile || activeOrder?.customerMobile) ?? undefined,
      vehiclePlate: isOccupied
        ? bm.vehicleNumber || activeOrder?.vehiclePlate
        : undefined,
      vehicleNumber: (bm.vehicleNumber || activeOrder?.vehiclePlate) ?? undefined,
      vehicleType: isOccupied
        ? (activeOrder?.vehicleTypeName || activeOrder?.vehicleCategory || activeOrder?.vehicleTypeCode || vt?.name)
        : undefined,
      vehicleTypeName: isOccupied ? (activeOrder?.vehicleTypeName || vt?.name) : undefined,
      vehicleTypeCode: isOccupied ? (activeOrder?.vehicleTypeCode || vt?.vehicleTypeCode) : undefined,
      vehicleTypeId: isOccupied ? (activeOrder?.vehicleTypeId || vt?.vehicleTypeId) : undefined,
      vehicleImageUrl: isOccupied ? (activeOrder?.vehicleImageUrl || (vt?.hasImage ? vt.imageUrl : undefined) || undefined) : undefined,
      hasImage: isOccupied ? (activeOrder?.hasImage ?? vt?.hasImage) : undefined,
      packageName: isOccupied
        ? activeOrder?.packageName || 'Washing Service'
        : 'Ready for Wash',
      orderId: isOccupied ? (bm.currentOrderId || activeOrder?.id) : undefined,
      currentOrderId: (bm.currentOrderId || activeOrder?.orderNumber) ?? undefined,
      totalAmount: bm.totalAmount ?? activeOrder?.totalAmount ?? 0,
      isLocked: bm.isLocked,
      remarks: bm.remarks ?? undefined,
      startTime: activeOrder?.createdAt || (isOccupied ? 'In Service' : '-'),
      duration: activeOrder?.waitTime || (isOccupied ? 'In Service' : '-'),
    };
  };

  // Sync 5 Washing Bays with active database orders (Fallback if offline)
  const syncBaysWithOrders = (currentOrders: PosOrder[], vTypes?: VehicleOption[]) => {
    setBays((prevBays) =>
      prevBays.map((bay) => {
        const bayNum = bay.bayNumber || parseInt(bay.id.replace(/\D/g, '') || '1', 10);
        const activeOrder = currentOrders.find(
          (o) =>
            o.assignedBayId === String(bayNum) &&
            (o.statusCode === 40 || o.statusCode === 50 || o.status === 'IN_SERVICE' || o.status === 'ASSIGNED_TO_BAY')
        );

        if (activeOrder) {
          const vt = activeOrder?.vehicleTypeId
            ? vTypes?.find((v) => v.vehicleTypeId === activeOrder.vehicleTypeId)
            : vTypes?.find(
                (v) =>
                  (v.name && activeOrder?.vehicleTypeName && v.name.toLowerCase() === activeOrder.vehicleTypeName.toLowerCase()) ||
                  (v.name && activeOrder?.vehicleCategory && v.name.toLowerCase() === activeOrder.vehicleCategory.toLowerCase())
              );

          return {
            ...bay,
            status: 'IN_SERVICE',
            customerName: activeOrder.customerName,
            vehiclePlate: activeOrder.vehiclePlate,
            packageName: activeOrder.packageName,
            vehicleType: activeOrder.vehicleTypeName || activeOrder.vehicleCategory || activeOrder.vehicleTypeCode || vt?.name,
            vehicleTypeName: activeOrder.vehicleTypeName || vt?.name,
            vehicleTypeCode: activeOrder.vehicleTypeCode || vt?.vehicleTypeCode,
            vehicleTypeId: activeOrder.vehicleTypeId || vt?.vehicleTypeId,
            vehicleImageUrl: activeOrder.vehicleImageUrl || (vt?.hasImage ? vt.imageUrl : undefined) || undefined,
            hasImage: activeOrder.hasImage ?? vt?.hasImage,
            orderId: activeOrder.id,
            startTime: activeOrder.createdAt,
            duration: activeOrder.waitTime || 'In Service',
          };
        }

        return {
          ...bay,
          status: 'AVAILABLE',
          customerName: 'No Vehicle',
          vehiclePlate: undefined,
          vehicleType: undefined,
          vehicleTypeName: undefined,
          vehicleTypeCode: undefined,
          vehicleTypeId: undefined,
          vehicleImageUrl: undefined,
          hasImage: false,
          packageName: 'Ready for Wash',
          orderId: undefined,
          startTime: '-',
          duration: '-',
        };
      })
    );
  };

  // Load orders and bays dynamically from dbo.BayMaster and dbo.CarWashOrder
  const loadOrders = async (silent: boolean = false, targetDayId?: number) => {
    if (isFetchingOrdersRef.current) return;
    isFetchingOrdersRef.current = true;
    try {
      if (!silent) setIsRefreshing(true);
      const effectiveDayId =
        targetDayId !== undefined
          ? targetDayId
          : (selectedHistoryDay?.dayId || (isDayOpen && activeDayId ? activeDayId : undefined));

      const ordersPromise = effectiveDayId
        ? fetchCarWashOrders('ALL', '', '', effectiveDayId)
        : fetchCarWashOrders('ALL', '', 'today');

      const baysPromise = fetchBayMasterList().catch((err) => {
        console.warn('Failed to fetch BayMaster list:', err);
        return [] as BayMasterRecord[];
      });

      // Fetch vehicle types only once on startup or when cache is empty
      const vTypesPromise =
        vehicleTypesRef.current && vehicleTypesRef.current.length > 0
          ? Promise.resolve(vehicleTypesRef.current)
          : fetchVehicleTypes().catch((err) => {
              console.warn('Failed to fetch vehicle types:', err);
              return [] as VehicleOption[];
            });

      const [apiOrders, bayMasterList, vTypes] = await Promise.all([
        ordersPromise,
        baysPromise,
        vTypesPromise,
      ]);

      const effectiveVehicleTypes =
        vTypes && vTypes.length > 0
          ? vTypes
          : vehicleTypesRef.current.length > 0
          ? vehicleTypesRef.current
          : vehicleTypes;
      if (vTypes && vTypes.length > 0 && vehicleTypesRef.current.length === 0) {
        vehicleTypesRef.current = vTypes;
        setVehicleTypes(vTypes);
      }

      const mappedOrders = apiOrders.map((o) => mapApiOrderToPosOrder(o, effectiveVehicleTypes));

      // Detect newly created orders from polling (e.g. from external Kiosk device)
      if (!isFirstLoadRef.current && knownOrderKeysRef.current.size > 0) {
        const newlyCreated = mappedOrders.filter((o) => {
          const key = String(o.orderId || o.id || o.orderNumber);
          return !knownOrderKeysRef.current.has(key);
        });

        if (newlyCreated.length > 0) {
          newlyCreated.forEach((ord, idx) => {
            const key = String(ord.orderId || ord.id || ord.orderNumber);
            knownOrderKeysRef.current.add(key);
            setTimeout(() => {
              setLatestOrderAlert({
                orderId: ord.orderId,
                orderNo: ord.orderNumber,
                customerName: ord.customerName,
                vehiclePlate: ord.vehiclePlate,
                vehicleType: ord.vehicleTypeName || ord.vehicleCategory,
                packageName: ord.packageName,
                amount: ord.totalAmount,
                payMode: ord.payMode || 'CASH',
                payStatus: String(ord.paymentStatus),
                isDealer: Boolean(ord.isDealer),
                dealerName: ord.dealerName,
                timestamp: new Date().toISOString(),
              });
              playOrderAlertSound();
            }, idx * 400);
          });
        }
      }

      mappedOrders.forEach((o) => {
        knownOrderKeysRef.current.add(String(o.orderId || o.id || o.orderNumber));
      });
      isFirstLoadRef.current = false;

      setOrders(mappedOrders);
      setRawBayMaster(bayMasterList);

      if (bayMasterList && bayMasterList.length > 0) {
        const mappedBays = bayMasterList.map((bm) =>
          mapBayMasterToWashingBay(bm, mappedOrders, effectiveVehicleTypes)
        );
        setBays(mappedBays);
      } else {
        syncBaysWithOrders(mappedOrders, effectiveVehicleTypes);
      }
    } catch (err: any) {
      if (!silent) {
        console.warn('Failed to fetch orders:', err?.message);
      }
    } finally {
      isFetchingOrdersRef.current = false;
      setLoadingOrders(false);
      setIsRefreshing(false);
    }
  };

  // Re-fetch when selected historical day or active business day changes
  useEffect(() => {
    loadOrders(false);
  }, [selectedHistoryDay, isDayOpen, activeDayId]);

  const formatFriendlyDate = (dateVal: any) => {
    if (!dateVal) return '';
    try {
      const dt = new Date(dateVal);
      if (isNaN(dt.getTime())) return String(dateVal);
      return dt.toLocaleDateString('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return String(dateVal);
    }
  };

  // Initial load, real-time help notification subscription, and auto-polling every 4 seconds
  useEffect(() => {
    loadOrders(false);

    // Initial load from persistent local storage & backend sync
    const localAlerts = getStoredPendingRequests();
    if (localAlerts.length > 0) {
      setActiveHelpAlerts(localAlerts);
    }

    fetchActiveHelpRequests()
      .then((alerts) => {
        if (alerts.length > 0) {
          setActiveHelpAlerts(alerts);
        }
      })
      .catch(() => {});

    // Real-time listener for instant help requests from Kiosk
    const unsubscribeHelp = subscribeToHelpRequests((newAlert) => {
      setActiveHelpAlerts((prev) => {
        const filtered = prev.filter((a) => a.id !== newAlert.id);
        return [newAlert, ...filtered];
      });
      setLatestHelpAlert(newAlert);
      playNotificationChime();
    });

    // Real-time listener for resolved requests across tabs
    const unsubscribeResolved = subscribeToHelpResolved((resolvedId) => {
      setActiveHelpAlerts((prev) => prev.filter((a) => a.id !== resolvedId));
      setLatestHelpAlert((prev) => (prev?.id === resolvedId ? null : prev));
    });

    // Real-time listener for instant new kiosk orders placed across tabs/kiosk
    const unsubscribeKioskOrders = subscribeToKioskOrders((newOrder) => {
      const orderKey = String(newOrder.orderId || newOrder.orderNo);
      if (knownOrderKeysRef.current.has(orderKey)) return;
      knownOrderKeysRef.current.add(orderKey);
      setLatestOrderAlert(newOrder);
      playOrderAlertSound();
      loadOrders(true);
    });

    const pollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadOrders(true);
      fetchActiveHelpRequests()
        .then((alerts) => {
          setActiveHelpAlerts((prev) => {
            // Never wipe out pending alerts if backend temporarily returns empty
            const map = new Map<string, HelpRequestItem>();
            prev.forEach((a) => {
              if (a.status === 'PENDING') map.set(a.id, a);
            });
            alerts.forEach((a) => {
              if (a.status === 'PENDING') map.set(a.id, a);
            });
            return Array.from(map.values());
          });
        })
        .catch(() => {});
    }, 12000);

    return () => {
      unsubscribeHelp();
      unsubscribeResolved();
      unsubscribeKioskOrders();
      clearInterval(pollTimer);
    };
  }, []);

  // Auto-hide Kiosk Help Pop-up after 5 seconds if not clicked
  useEffect(() => {
    if (!latestHelpAlert) return;
    const hideTimer = setTimeout(() => {
      setLatestHelpAlert(null);
    }, 5000);
    return () => clearTimeout(hideTimer);
  }, [latestHelpAlert]);

  // Auto-hide Kiosk New Order Pop-up after 8 seconds
  useEffect(() => {
    if (!latestOrderAlert) return;
    const hideTimer = setTimeout(() => {
      setLatestOrderAlert(null);
    }, 8000);
    return () => clearTimeout(hideTimer);
  }, [latestOrderAlert]);

  // 1. Open Payment Modal Action (YeahPay QR, YeahPay Card & Cash)
  const handleOpenPaymentModal = (order: PosOrder) => {
    setSelectedOrderForPayment(order);
    setPaymentModalVisible(true);
  };

  const handlePayOrder = (order: PosOrder) => {
    handleOpenPaymentModal(order);
  };

  const handlePaymentCompleted = async (orderId: string, method: PaymentMethodType) => {
    const paidOrder = selectedOrderForPayment;
    setPaymentModalVisible(false);
    setSelectedOrderForPayment(null);
    await loadOrders(false);

    // Open physical cash drawer automatically for CASH payments (non-blocking; respects Backoffice ON/OFF)
    if (String(method || '').trim().toUpperCase() === 'CASH') {
      openCashDrawerApi({
        actionType: 'Cash Sale',
        actionReason: 'POS Cash Payment',
        amount: paidOrder?.totalAmount ?? null,
        remarks: paidOrder?.orderNumber ? `Order #${paidOrder.orderNumber}` : `Order ${orderId}`,
        source: 'POS',
      }).catch(() => {});
    }
  };

  // 2. Open Assign Bay Modal (refreshes live bay statuses from DB first)
  const handleOpenAssignModal = async (order: PosOrder) => {
    setSelectedOrderForAssign(order);
    setSelectedBayToAssign(null);
    setAssignModalVisible(true);
    await loadOrders(true).catch(() => {});
  };

  // 3. Confirm Bay Assignment -> updates dbo.BayMaster, sets StatusCode = 50 (IN_SERVICE), assigns bay
  const handleConfirmAssign = async (bayIdStr: string) => {
    if (!selectedOrderForAssign || isAssigning) return;
    setIsAssigning(true);
    const orderId = selectedOrderForAssign.orderId || parseInt(selectedOrderForAssign.id, 10);
    const bayNum = parseInt(bayIdStr.replace(/\D/g, '') || '1', 10);

    try {
      // 1. Update CarWashOrder + BayMaster atomically in SQL Server first
      await updateOrderStatus(orderId, {
        statusCode: 50, // IN_SERVICE
        bayId: bayNum,
        changedBy: cashierName,
        remarks: `Assigned to Washing Bay ${bayNum} - Service started`,
      });

      // Clear post-completion add-on flag once order is sent back to a bay
      setOrdersWithNewAddons((prev) => {
        if (!prev[orderId]) return prev;
        const next = { ...prev };
        delete next[orderId];
        return next;
      });

      // 2. Optimistic local state update
      setOrders((prev) =>
        prev.map((o) => {
          const id = o.orderId || parseInt(o.id, 10);
          if (id === orderId) {
            return {
              ...o,
              statusCode: 50,
              status: 'IN_SERVICE',
              statusName: 'In Service',
              assignedBayId: String(bayNum),
              assignedBayName: `Bay ${bayNum}`,
              startedDate: new Date().toISOString(),
            };
          }
          return o;
        })
      );

      setAssignModalVisible(false);
      setSelectedOrderForAssign(null);
      setSelectedBayToAssign(null);
      await loadOrders(false);
    } catch (err: any) {
      console.error('Assignment Error:', err);
      Alert.alert('Assignment Error', err?.message || 'Failed to assign bay.');
      await loadOrders(false);
    } finally {
      setIsAssigning(false);
    }
  };

  // 4. Start Car Wash Service (StatusCode 50)
  const handleStartOrder = async (order: PosOrder) => {
    const orderId = order.orderId || parseInt(order.id, 10);
    const bayNum = order.assignedBayId ? parseInt(String(order.assignedBayId), 10) : undefined;
    try {
      await updateOrderStatus(orderId, {
        statusCode: 50, // IN_SERVICE
        changedBy: cashierName,
        remarks: `Car wash service commenced in ${order.assignedBayName || 'Bay'}`,
      });
      if (bayNum) {
        await updateBayMasterStatus(bayNum, 'IN_SERVICE').catch(() => {});
      }
      await loadOrders(false);
    } catch (err: any) {
      Alert.alert('Start Error', err?.message || 'Failed to start service.');
    }
  };

  // 5. Mark Service as Completed (StatusCode 60)
  const handleCompleteOrder = async (order: PosOrder) => {
    const orderId = order.orderId || parseInt(order.id, 10);
    const bayNum = order.assignedBayId ? parseInt(String(order.assignedBayId), 10) : undefined;
    const nowIso = new Date().toISOString();

    // Optimistic UI update immediately
    setOrders((prev) =>
      prev.map((o) => {
        const id = o.orderId || parseInt(o.id, 10);
        if (id === orderId) {
          return {
            ...o,
            statusCode: 60,
            status: 'COMPLETED',
            completedDate: o.completedDate || nowIso,
          };
        }
        return o;
      })
    );
    setViewModalVisible(false);
    setSelectedOrderForView(null);

    try {
      await updateOrderStatus(orderId, {
        statusCode: 60, // COMPLETED
        changedBy: cashierName,
        remarks: 'Washing, drying and inspection completed',
      });
      // Release bay in dbo.BayMaster
      if (bayNum) {
        await releaseBayMaster(bayNum).catch(() => {});
      }
      await loadOrders(false);
    } catch (err: any) {
      console.error('Complete Error:', err);
      Alert.alert('Complete Error', err?.message || 'Failed to complete service.');
      await loadOrders(false);
    }
  };

  // 6. Close Order (StatusCode 70)
  const handleCloseOrder = async (order: PosOrder, skipAddonCheck = false) => {
    const orderId = order.orderId || parseInt(order.id, 10);
    if (!skipAddonCheck) {
      const pendingAmt = order.pendingAddonAmount || 0;
      if (pendingAmt > 0) {
        setViewModalVisible(false);
        setPendingCloseAfterAddons(order);
        setSelectedOrderForAddService(order);
        setAddServiceModalMode('SETTLE_PENDING');
        setAddServiceModalVisible(true);
        return;
      }
    }
    const bayNum = order.assignedBayId ? parseInt(String(order.assignedBayId), 10) : undefined;
    const nowIso = new Date().toISOString();

    // Optimistic UI update immediately
    setOrders((prev) =>
      prev.map((o) => {
        const id = o.orderId || parseInt(o.id, 10);
        if (id === orderId) {
          return {
            ...o,
            statusCode: 70,
            status: 'CLOSED',
            completedDate: o.completedDate || nowIso,
            closedDate: o.closedDate || nowIso,
          };
        }
        return o;
      })
    );
    setViewModalVisible(false);
    setSelectedOrderForView(null);

    try {
      await updateOrderStatus(orderId, {
        statusCode: 70, // CLOSED
        changedBy: cashierName,
        remarks: 'Vehicle handed over to customer - order closed',
      });
      // Release bay in dbo.BayMaster
      if (bayNum) {
        await releaseBayMaster(bayNum).catch(() => {});
      }
      await loadOrders(false);
    } catch (err: any) {
      console.error('Close Error:', err);
      Alert.alert('Close Error', err?.message || 'Failed to close order.');
      await loadOrders(false);
    }
  };

  // 6b. Cancel Order Action (opens custom confirmation modal)
  const handleCancelOrder = (order: PosOrder) => {
    setOrderToCancel(order);
    setCancelConfirmModalVisible(true);
  };

  // Execute Cancellation (called from custom modal confirmation)
  const executeCancellation = async () => {
    if (!orderToCancel) return;
    const order = orderToCancel;
    const orderId = order.orderId || parseInt(order.id, 10);
    if (!orderId) return;
    const bayNum = order.assignedBayId ? parseInt(String(order.assignedBayId), 10) : undefined;

    setIsCancellingOrder(true);
    // Optimistic UI update
    setOrders((prev) =>
      prev.map((o) => {
        const id = o.orderId || parseInt(o.id, 10);
        if (id === orderId) {
          return {
            ...o,
            statusCode: 80,
            status: 'CANCELLED',
            paymentStatus: 'CANCELLED',
            assignedBayId: undefined,
            assignedBayName: undefined,
          };
        }
        return o;
      })
    );

    try {
      await updateOrderStatus(orderId, {
        statusCode: 80, // CANCELLED
        changedBy: cashierName,
        remarks: 'Order cancelled by cashier',
      });
      if (bayNum) {
        await releaseBayMaster(bayNum).catch(() => {});
      }
      setCancelConfirmModalVisible(false);
      setOrderToCancel(null);
      setViewModalVisible(false);
      setSelectedOrderForView(null);
      await loadOrders(false);
    } catch (err: any) {
      console.error('Cancel Order Error:', err);
      Alert.alert('Cancel Error', err?.message || 'Failed to cancel order.');
      await loadOrders(false);
    } finally {
      setIsCancellingOrder(false);
    }
  };

  // 7. View Audit History
  const handleViewHistory = async (order: PosOrder) => {
    const orderId = order.orderId || parseInt(order.id, 10);
    setHistoryOrderNo(order.orderNumber);
    setLoadingHistory(true);
    setHistoryModalVisible(true);
    try {
      const history = await fetchCarWashOrderHistory(orderId);
      setOrderHistoryList(history);
    } catch (err: any) {
      Alert.alert('History Error', err?.message || 'Failed to fetch status history.');
    } finally {
      setLoadingHistory(false);
    }
  };

  // Open In-Service View Modal
  const handleOpenViewModal = (order: PosOrder) => {
    setSelectedOrderForView(order);
    setViewOrderAddonsSummary(null);
    setViewModalVisible(true);
    const numericId = order.orderId || parseInt(order.id, 10);
    if (numericId) {
      fetchOrderAddons(numericId)
        .then((summary) => setViewOrderAddonsSummary(summary))
        .catch(() => {});
    }
  };

  const handleOpenAddServiceModal = (order: PosOrder, mode: 'SELECT' | 'SETTLE_PENDING' = 'SELECT') => {
    setViewModalVisible(false);
    setPendingCloseAfterAddons(null);
    setSelectedOrderForAddService(order);
    setAddServiceModalMode(mode);
    setAddServiceModalVisible(true);
  };

  // Select Bay from Bay Overview
  const handleSelectBay = (bay: WashingBay) => {
    if (bay.status === 'AVAILABLE') {
      const waitingOrder = orders.find((o) => o.statusCode === 30 || o.status === 'WAITING_ASSIGN');
      if (waitingOrder) {
        handleOpenAssignModal(waitingOrder);
      } else {
        Alert.alert(bay.name, 'This bay is currently available. There are no paid waiting orders to assign.');
      }
    } else {
      const order =
        orders.find(
          (o) =>
            (bay.currentOrderId && o.orderNumber === bay.currentOrderId) ||
            (bay.orderId && (o.id === bay.orderId || o.orderNumber === bay.orderId))
        ) ||
        orders.find(
          (o) =>
            String(o.assignedBayId) === String(bay.bayNumber) &&
            (o.statusCode === 40 || o.statusCode === 50 || o.status === 'IN_SERVICE' || o.status === 'ASSIGNED_TO_BAY')
        );
      if (order) {
        handleOpenViewModal(order);
      }
    }
  };

  const handleManageBays = () => {
    handleSelectTab('BAYS');
  };

  const availableBays = bays.filter((b) => {
    if (b.status !== 'AVAILABLE') return false;
    // Strictly ensure no active order (StatusCode 40 or 50) is occupying this bay
    const bayNum = b.bayNumber || parseInt(b.id.replace(/\D/g, '') || '1', 10);
    const isOccupiedByOrder = orders.some(
      (o) =>
        (o.assignedBayId === String(bayNum) || (o.assignedBayName && o.assignedBayName.includes(String(bayNum)))) &&
        (o.statusCode === 40 || o.statusCode === 50 || o.status === 'IN_SERVICE' || o.status === 'ASSIGNED_TO_BAY')
    );
    return !isOccupiedByOrder;
  });

  // Compute dynamic summary metrics from orders
  const totalOrdersCount = orders.length;
  const inServiceCount = orders.filter(
    (o) => o.statusCode === 50 || o.status === 'IN_SERVICE'
  ).length;
  const closedCount = orders.filter(
    (o) => o.statusCode === 70 || o.status === 'CLOSED'
  ).length;
  // Revenue: Strictly calculate only successful PAID orders (exclude cancelled & pending unpaid orders)
  const totalRevenue = orders
    .filter(
      (o) =>
        (o.paymentStatus === 'PAID' || (o.statusCode != null && o.statusCode >= 30)) &&
        o.statusCode !== 80 &&
        o.paymentStatus !== 'CANCELLED'
    )
    .reduce((sum, o) => sum + (o.totalAmount || 0), 0);

  const formattedTodayDate = formatSgDate(getDbTime(), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const formatFullDate = (d?: string | Date | null) => {
    if (!d) return formattedTodayDate;
    return formatSgDate(d, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  };

  return (
    <View style={styles.screenContainer}>
      {/* Top Navbar Header matching the screenshot */}
      {activeTab !== 'SETTLEMENT' && (
      <PosTopNavbar 
        cashierName={cashierName} 
        categoryBadge={activeTab === 'REPORTS' ? '2026' : undefined}
        screenName={
          activeTab === 'CUSTOMERS'
            ? 'PosCustomerHistoryView.tsx'
            : activeTab === 'DEALERS'
            ? 'PosDealerManagementView.tsx'
            : activeTab === 'BAYS'
            ? 'BayMasterManagementView.tsx'
            : activeTab === 'HISTORY'
            ? 'BusinessDayHistoryView.tsx'
            : activeTab === 'REPORTS'
            ? 'PosReportsView.tsx'
            : activeTab === 'SETTINGS'
            ? 'PosSettingsView.tsx'
            : 'DashboardScreen.tsx (OrdersScreen.tsx)'
        }
        pageTitle={
          activeTab === 'CUSTOMERS'
            ? 'Customer History'
            : activeTab === 'DEALERS'
            ? 'Dealer Accounts & Credit'
            : activeTab === 'BAYS'
            ? 'Bay Management'
            : activeTab === 'HISTORY'
            ? 'Business Day History'
            : activeTab === 'REPORTS'
            ? 'SALES ANALYTICS 📊'
            : activeTab === 'SETTINGS'
            ? 'Settings'
            : activeTab === 'CASH_DRAWER'
            ? 'Cash Drawer'
            : selectedHistoryDay
            ? 'Orders (History)'
            : "Today's orders"
        }
        pageSubtitle={
          activeTab === 'CUSTOMERS'
            ? 'Lifetime car wash records, vehicle history, customer loyalty & spend logs'
            : activeTab === 'DEALERS'
            ? 'Commercial fleet accounts, credit ledger history, and payment settlement flow'
            : activeTab === 'HISTORY'
            ? 'Immutable shift records, sales telemetry, and completed wash orders'
            : activeTab === 'BAYS'
            ? 'Physical wash bays & layout mapping'
            : activeTab === 'CASH_DRAWER'
            ? 'Manual drawer access & activity audit'
            : activeTab === 'REPORTS'
            ? 'Real-time insights for better sales analytics 🚀'
            : activeTab === 'ORDERS'
            ? (selectedHistoryDay
                ? formatFullDate(selectedHistoryDay.businessDate)
                : formattedTodayDate)
            : undefined
        }
        rightCustomActions={
          activeTab === 'REPORTS' ? (
            <View style={styles.navbarCustomerActions}>
              <TouchableOpacity
                style={[
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 7,
                    height: 38,
                    paddingHorizontal: 13,
                    borderRadius: 10,
                    backgroundColor: '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#CBD5E1',
                    maxWidth: 240,
                    shadowColor: '#0F172A',
                    shadowOffset: { width: 0, height: 1 },
                    shadowOpacity: 0.05,
                    shadowRadius: 3,
                    elevation: 1,
                  },
                  !reportsUserMeta.canSwitch && { opacity: 0.9 },
                ]}
                disabled={!reportsUserMeta.canSwitch}
                onPress={() => setIsReportsUserPickerOpen(true)}
                activeOpacity={0.8}
                accessibilityLabel="Select User Sales Report"
              >
                <Ionicons
                  name={reportsUserMeta.isAll ? 'globe-outline' : 'person-circle-outline'}
                  size={16}
                  color="#EA580C"
                />
                <Text
                  style={{ fontSize: 13, fontWeight: '700', color: '#0F172A', flexShrink: 1 }}
                  numberOfLines={1}
                >
                  {reportsUserMeta.label}
                </Text>
                {reportsUserMeta.canSwitch && (
                  <Ionicons name="chevron-down" size={14} color="#64748B" />
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.navbarRedSquareBtn,
                  isReportsDownloadModalOpen && { backgroundColor: '#FEE2E2', borderColor: '#E60012' },
                ]}
                onPress={() => setIsReportsDownloadModalOpen(true)}
                activeOpacity={0.8}
                accessibilityLabel="Download Sales Report"
              >
                <Ionicons name="download-outline" size={19} color="#E60012" />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.navbarRedSquareBtn,
                  isReportsFilterOpen && { backgroundColor: '#FEE2E2', borderColor: '#E60012' },
                ]}
                onPress={() => setIsReportsFilterOpen((prev) => !prev)}
                activeOpacity={0.8}
                accessibilityLabel="Filter Options"
              >
                <Ionicons name="options-outline" size={19} color="#E60012" />
              </TouchableOpacity>
            </View>
          ) : undefined
        }
        onLogout={onLogout} 
        onSearch={setSearchQuery}
        showSearch={activeTab === 'ORDERS'}
        showDayStatus={activeTab === 'ORDERS'}
        onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
        onPressNotification={() => setNotificationModalVisible(true)}
        onPressDayManagement={() => {
          useDayManagementStore.getState().openModal();
        }}
        unreadCount={
          orders.filter((o) => o.statusCode === 30 || (o.paymentStatus === 'PAID' && !o.assignedBayId)).length +
          activeHelpAlerts.length
        }
      />
      )}

      {/* ================= FLOATING TOAST POP-UP: KIOSK HELP (CENTERED) ================= */}
      {latestHelpAlert && (
        <View style={styles.helpToastContainer} pointerEvents="box-none">
          <View
            style={[
              styles.helpToastCard,
              {
                backgroundColor: '#FFFFFF',
                borderRadius: 16,
                borderWidth: 1,
                borderColor: '#FECACA',
                overflow: 'hidden',
                shadowColor: '#DC2626',
                shadowOffset: { width: 0, height: 8 },
                shadowOpacity: 0.12,
                shadowRadius: 20,
                elevation: 8,
              },
            ]}
          >
            <View style={[styles.helpToastContent, { paddingHorizontal: 16, paddingVertical: 14 }]}>
              <View style={styles.helpToastTopRow}>
                <View
                  style={[
                    styles.helpToastIconWrapper,
                    {
                      backgroundColor: '#FEF2F2',
                      borderColor: '#FECACA',
                      borderRadius: 12,
                      width: 40,
                      height: 40,
                    },
                  ]}
                >
                  <Ionicons name="notifications-outline" size={20} color="#DC2626" />
                </View>

                <View style={styles.helpToastTextCol}>
                  <View style={styles.helpToastBadgeRow}>
                    <Text style={[styles.helpToastTitle, { color: '#0F172A' }]}>
                      Customer Assistance Needed
                    </Text>
                    <View
                      style={[
                        styles.helpToastBadge,
                        { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
                      ]}
                    >
                      <Text style={[styles.helpToastBadgeText, { color: '#DC2626' }]}>KIOSK</Text>
                    </View>
                  </View>

                  <Text style={[styles.helpToastLocation, { color: '#334155' }]}>
                    {latestHelpAlert.location} •{' '}
                    <Text style={[styles.helpToastStep, { color: '#64748B' }]}>
                      {latestHelpAlert.step}
                    </Text>
                  </Text>

                  <Text style={[styles.helpToastMessage, { color: '#64748B' }]} numberOfLines={1}>
                    Customer requested help at {latestHelpAlert.location}
                  </Text>
                </View>

                <TouchableOpacity
                  style={[
                    styles.helpToastCloseBtn,
                    {
                      backgroundColor: '#F8FAFC',
                      borderColor: '#E2E8F0',
                    },
                  ]}
                  onPress={() => {
                    if (latestHelpAlert) {
                      resolveHelpRequest(latestHelpAlert.id);
                      setActiveHelpAlerts((prev) => prev.filter((a) => a.id !== latestHelpAlert.id));
                    }
                    setLatestHelpAlert(null);
                  }}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Close notification"
                >
                  <Ionicons name="close" size={16} color="#64748B" />
                </TouchableOpacity>
              </View>

              {/* Progress Bar */}
              <View style={[styles.helpToastProgressTrack, { backgroundColor: '#FEE2E2', marginTop: 10 }]}>
                <View style={[styles.helpToastProgressBar, { backgroundColor: '#DC2626' }]} />
              </View>
            </View>
          </View>
        </View>
      )}

      {/* ================= FLOATING TOAST POP-UP: NEW KIOSK ORDER ================= */}
      {latestOrderAlert && (
        <View style={styles.orderToastContainer} pointerEvents="box-none">
          <View style={styles.orderToastCard}>
            {/* Clean executive light floating toast */}
            <View
              style={[
                styles.orderToastContent,
                {
                  backgroundColor: '#FFFFFF',
                  borderRadius: 16,
                  paddingHorizontal: 16,
                  paddingVertical: 14,
                  borderWidth: 1,
                  borderColor:
                    latestOrderAlert.payStatus === 'PENDING' ? '#FDE68A' : '#BBF7D0',
                  shadowColor: '#0F172A',
                  shadowOffset: { width: 0, height: 8 },
                  shadowOpacity: 0.1,
                  shadowRadius: 20,
                  elevation: 8,
                },
              ]}
            >
              <View style={styles.orderToastTopRow}>
                <View
                  style={[
                    styles.orderToastIconWrapper,
                    {
                      backgroundColor:
                        latestOrderAlert.payStatus === 'PENDING' ? '#FFFBEB' : '#ECFDF5',
                      borderWidth: 1,
                      borderColor:
                        latestOrderAlert.payStatus === 'PENDING' ? '#FDE68A' : '#BBF7D0',
                      borderRadius: 12,
                      width: 40,
                      height: 40,
                    },
                  ]}
                >
                  <Ionicons
                    name={latestOrderAlert.isDealer ? 'business-outline' : 'car-sport-outline'}
                    size={20}
                    color={latestOrderAlert.payStatus === 'PENDING' ? '#D97706' : '#059669'}
                  />
                </View>

                <View style={styles.orderToastTextCol}>
                  <View style={styles.orderToastBadgeRow}>
                    <Text style={[styles.orderToastTitle, { color: '#0F172A' }]}>
                      {latestOrderAlert.isDealer ? 'New Dealer Fleet Order' : 'New Kiosk Order'}
                    </Text>
                    <View
                      style={[
                        styles.orderToastBadge,
                        latestOrderAlert.isDealer
                          ? { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }
                          : { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
                      ]}
                    >
                      <Text
                        style={[
                          styles.orderToastBadgeText,
                          latestOrderAlert.isDealer ? { color: '#2563EB' } : { color: '#DC2626' },
                        ]}
                      >
                        {latestOrderAlert.isDealer ? 'DEALER' : 'KIOSK'}
                      </Text>
                    </View>
                  </View>

                  <Text style={[styles.orderToastDetails, { color: '#64748B' }]} numberOfLines={1}>
                    <Text style={[styles.orderToastOrderNo, { color: '#0F172A' }]}>
                      {latestOrderAlert.orderNo}
                    </Text>
                    {' • '}
                    <Text style={[styles.orderToastPlate, { color: '#2563EB' }]}>
                      {latestOrderAlert.vehiclePlate}
                    </Text>
                    {' • '}
                    <Text style={[styles.orderToastCustomer, { color: '#475569' }]}>
                      {latestOrderAlert.isDealer && latestOrderAlert.dealerName
                        ? latestOrderAlert.dealerName
                        : latestOrderAlert.customerName}
                    </Text>
                  </Text>

                  <View style={styles.orderToastSubRow}>
                    <Text style={[styles.orderToastPkg, { color: '#64748B' }]} numberOfLines={1}>
                      {latestOrderAlert.packageName}
                    </Text>
                    <Text style={[styles.orderToastAmount, { color: '#0F172A' }]}>
                      ${latestOrderAlert.amount.toFixed(2)}
                    </Text>
                    <View
                      style={[
                        styles.orderToastPayPill,
                        {
                          backgroundColor:
                            latestOrderAlert.payStatus === 'PENDING' ? '#FFFBEB' : '#ECFDF5',
                          borderWidth: 1,
                          borderColor:
                            latestOrderAlert.payStatus === 'PENDING' ? '#FDE68A' : '#BBF7D0',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.orderToastPayPillText,
                          {
                            color: latestOrderAlert.payStatus === 'PENDING' ? '#B45309' : '#047857',
                          },
                        ]}
                      >
                        {latestOrderAlert.payMode} • {latestOrderAlert.payStatus}
                      </Text>
                    </View>
                  </View>
                </View>

                <TouchableOpacity
                  style={styles.orderToastCloseBtn}
                  onPress={() => setLatestOrderAlert(null)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Close notification"
                >
                  <Text style={styles.orderToastCloseIcon}>✕</Text>
                </TouchableOpacity>
              </View>

              {/* 8-Second Animated Progress Bar */}
              <View style={styles.orderToastProgressTrack}>
                <View style={[
                  styles.orderToastProgressBar,
                  latestOrderAlert.payStatus === 'PENDING'
                    ? { backgroundColor: '#F59E0B' }
                    : { backgroundColor: '#22C55E' }
                ]} />
              </View>
            </View>
          </View>
        </View>
      )}

      {/* Slide-out Sidebar Drawer with Backdrop */}
      {isSidebarOpen && (
        <View style={styles.sidebarOverlayContainer}>
          {/* Backdrop: click anywhere outside to close */}
          <TouchableOpacity
            style={styles.sidebarBackdrop}
            activeOpacity={1}
            onPress={() => setIsSidebarOpen(false)}
          />

          {/* Drawer Sidebar */}
          <View style={styles.sidebarDrawerWrapper}>
            <PosSidebar
              activeTab={activeTab}
              onClose={() => setIsSidebarOpen(false)}
              onSelectTab={(tab) => {
                handleSelectTab(tab);
                setIsSidebarOpen(false);
              }}
              currentMode={currentMode}
              onSwitchMode={(mode) => {
                setIsSidebarOpen(false);
                onSwitchMode?.(mode);
              }}
              onSwitchToKiosk={() => {
                setIsSidebarOpen(false);
                onSwitchToKiosk?.();
              }}
            />
          </View>
        </View>
      )}

      {/* Main Scrollable Content Area */}
      <ScrollView
        ref={mainScrollRef}
        style={styles.mainPane}
        contentContainerStyle={[styles.mainContent, isMobile && { padding: 12, paddingBottom: 32 }, (activeTab === 'SETTLEMENT' || activeTab === 'CASH_DRAWER') && { padding: 0, maxWidth: '100%' }]}
        nestedScrollEnabled={true}
        keyboardShouldPersistTaps="handled"
      >
        {activeTab === 'SETTINGS' ? (
          <PosSettingsView
            cashierName={cashierName}
            onBackToOrders={() => handleSelectTab('ORDERS')}
          />
        ) : activeTab === 'BAYS' ? (
          <BayMasterManagementView
            bays={rawBayMaster}
            onRefresh={() => loadOrders(false)}
            onBackToOrders={() => handleSelectTab('ORDERS')}
          />
        ) : activeTab === 'SETTLEMENT' ? (
          <SettlementScreen
            cashierName={cashierName}
            onBack={() => handleSelectTab('ORDERS')}
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
          />
        ) : activeTab === 'CASH_DRAWER' ? (
          <CashDrawerScreen
            cashierName={cashierName}
            onBack={() => handleSelectTab('ORDERS')}
          />
        ) : activeTab === 'REPORTS' ? (
          <PosReportsView
            orders={orders}
            bays={rawBayMaster}
            cashierName={cashierName}
            onBackToOrders={() => handleSelectTab('ORDERS')}
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
            refreshTrigger={reportsRefreshTrigger}
            isFilterOpen={isReportsFilterOpen}
            onCloseFilter={() => setIsReportsFilterOpen(false)}
            isDownloadModalOpen={isReportsDownloadModalOpen}
            onCloseDownloadModal={() => setIsReportsDownloadModalOpen(false)}
            isUserPickerOpen={isReportsUserPickerOpen}
            onCloseUserPicker={() => setIsReportsUserPickerOpen(false)}
            onUserViewMetaChange={setReportsUserMeta}
          />
        ) : activeTab === 'CUSTOMERS' ? (
          <PosCustomerHistoryView
            cashierName={cashierName}
            onBackToOrders={() => handleSelectTab('ORDERS')}
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
            searchQuery={searchQuery}
            refreshTrigger={customerRefreshTrigger}
          />
        ) : activeTab === 'DEALERS' ? (
          <PosDealerManagementView
            cashierName={cashierName}
            onBackToOrders={() => handleSelectTab('ORDERS')}
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
          />
        ) : activeTab === 'HISTORY' ? (
          <BusinessDayHistoryView
            onBackToOrders={() => handleSelectTab('ORDERS')}
            onSelectDayToViewInOrders={(day) => {
              setSelectedHistoryDay(day);
              handleSelectTab('ORDERS');
            }}
            refreshTrigger={historyRefreshTrigger}
          />
        ) : (
          <View style={styles.ordersContentWrapper}>
            {/* Historical Day Banner if viewing closed day */}
            {selectedHistoryDay && (
              <View style={[styles.todayHeaderSection, { marginBottom: 12 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.todaySubtitle}>
                    Viewing historical shift records for {formatFullDate(selectedHistoryDay.businessDate)}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.returnActiveBtn}
                  onPress={() => setSelectedHistoryDay(null)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.returnActiveBtnText}>◀ Return to Active Day</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* 2. Four Interactive Summary Cards */}
            <View style={styles.summaryCardsRow}>
              {/* Card 1: TOTAL ORDERS -> Filters table to show all orders */}
              <TouchableOpacity
                style={[
                  styles.summaryCard,
                  styles.summaryCardClickable,
                  orderTableFilter === 'ALL' && styles.summaryCardActiveRed,
                  isMobile && { minWidth: '47%', flexGrow: 1 },
                ]}
                onPress={handleShowAllOrders}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel="Show all orders"
              >
                <View style={[styles.summaryAccentBar, { backgroundColor: '#ED0712' }]} />
                <View style={[styles.summaryDecorGlow, { backgroundColor: '#FEE2E2' }]} />
                <View style={styles.summaryCardInner}>
                  <View style={[styles.summaryIconBadge, { backgroundColor: '#FEF2F2', borderColor: '#FECACA' }]}>
                    <Ionicons name="receipt-outline" size={21} color="#ED0712" />
                  </View>
                  <View style={styles.summaryTextCol}>
                    <Text style={styles.summaryCardLabel}>TOTAL ORDERS</Text>
                    <Text style={styles.summaryCardValue}>{totalOrdersCount}</Text>
                    <Text style={styles.summaryCardSubtext}>All today's tickets</Text>
                  </View>
                </View>
                {orderTableFilter === 'ALL' && (
                  <View style={[styles.summaryActiveDot, { backgroundColor: '#ED0712' }]} />
                )}
              </TouchableOpacity>

              {/* Card 2: IN SERVICE -> Smooth scroll down to Bay Overview screen */}
              <TouchableOpacity
                style={[
                  styles.summaryCard,
                  styles.summaryCardClickable,
                  orderTableFilter === 'IN_SERVICE' && styles.summaryCardActiveBlue,
                  isMobile && { minWidth: '47%', flexGrow: 1 },
                ]}
                onPress={handleScrollToBays}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel="Scroll down to Bay Overview screen"
              >
                <View style={[styles.summaryAccentBar, { backgroundColor: '#2563EB' }]} />
                <View style={[styles.summaryDecorGlow, { backgroundColor: '#DBEAFE' }]} />
                <View style={styles.summaryCardInner}>
                  <View style={[styles.summaryIconBadge, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }]}>
                    <Ionicons name="car-sport-outline" size={21} color="#2563EB" />
                  </View>
                  <View style={styles.summaryTextCol}>
                    <Text style={styles.summaryCardLabel}>IN SERVICE</Text>
                    <Text style={styles.summaryCardValue}>{inServiceCount}</Text>
                    <Text style={styles.summaryCardSubtext}>Active in wash bays</Text>
                  </View>
                </View>
                <View style={styles.summaryCornerArrow}>
                  <Ionicons name="arrow-down-outline" size={13} color="#2563EB" />
                </View>
              </TouchableOpacity>

              {/* Card 3: CLOSED -> Filters table to show closed orders */}
              <TouchableOpacity
                style={[
                  styles.summaryCard,
                  styles.summaryCardClickable,
                  orderTableFilter === 'CLOSED' && styles.summaryCardActiveGreen,
                  isMobile && { minWidth: '47%', flexGrow: 1 },
                ]}
                onPress={handleShowClosedOrders}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel="Show closed orders"
              >
                <View style={[styles.summaryAccentBar, { backgroundColor: '#059669' }]} />
                <View style={[styles.summaryDecorGlow, { backgroundColor: '#D1FAE5' }]} />
                <View style={styles.summaryCardInner}>
                  <View style={[styles.summaryIconBadge, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
                    <Ionicons name="checkmark-done-circle-outline" size={22} color="#059669" />
                  </View>
                  <View style={styles.summaryTextCol}>
                    <Text style={styles.summaryCardLabel}>CLOSED</Text>
                    <Text style={styles.summaryCardValue}>{closedCount}</Text>
                    <Text style={styles.summaryCardSubtext}>Completed & settled</Text>
                  </View>
                </View>
                {orderTableFilter === 'CLOSED' && (
                  <View style={[styles.summaryActiveDot, { backgroundColor: '#059669' }]} />
                )}
              </TouchableOpacity>

              {/* Card 4: REVENUE -> Opens Sales Report screen */}
              <TouchableOpacity
                style={[
                  styles.summaryCard,
                  styles.summaryCardClickable,
                  isMobile && { minWidth: '47%', flexGrow: 1 },
                ]}
                onPress={handleShowSalesReport}
                activeOpacity={0.82}
                accessibilityRole="button"
                accessibilityLabel="Open Sales Report screen"
              >
                <View style={[styles.summaryAccentBar, { backgroundColor: '#D97706' }]} />
                <View style={[styles.summaryDecorGlow, { backgroundColor: '#FEF3C7' }]} />
                <View style={styles.summaryCardInner}>
                  <View style={[styles.summaryIconBadge, { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' }]}>
                    <Ionicons name="wallet-outline" size={21} color="#D97706" />
                  </View>
                  <View style={styles.summaryTextCol}>
                    <Text style={styles.summaryCardLabel}>REVENUE</Text>
                    <Text style={styles.summaryCardValue}>${totalRevenue.toFixed(2)}</Text>
                    <Text style={styles.summaryCardSubtext}>Today's gross sales</Text>
                  </View>
                </View>
                <View style={[styles.summaryCornerArrow, { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' }]}>
                  <Ionicons name="arrow-forward-outline" size={13} color="#D97706" />
                </View>
              </TouchableOpacity>
            </View>

            {/* 3. Order Queue Section with Real SQL Server Data & Actions */}
            <OrderQueueTable
              orders={orders}
              searchQuery={searchQuery}
              currentFilter={orderTableFilter}
              onFilterChange={setOrderTableFilter}
              onAssignOrder={handleOpenAssignModal}
              onViewOrder={handleOpenViewModal}
              onPayOrder={handlePayOrder}
              onStartOrder={handleStartOrder}
              onCompleteOrder={handleCompleteOrder}
              onCloseOrder={handleCloseOrder}
              onCancelOrder={handleCancelOrder}
              onViewHistory={handleViewHistory}
              onAddService={(order) => handleOpenAddServiceModal(order, 'SELECT')}
              onRefresh={() => loadOrders(false)}
              isRefreshing={isRefreshing}
            />

            {/* 4. Bay Overview Section: Exactly 5 Washing Bays synced with SQL Server */}
            <View
              nativeID="pos-bay-overview-section"
              {...({ id: 'pos-bay-overview-section' } as any)}
              onLayout={(event) => {
                bayOverviewYRef.current = event.nativeEvent.layout.y;
              }}
            >
              <BayOverviewCards
                bays={bays}
                vehicleTypes={vehicleTypes}
                onSelectBay={handleSelectBay}
                onManageBays={handleManageBays}
              />
            </View>
          </View>
        )}
      </ScrollView>

      {/* ================= MODAL: ASSIGN TO BAY ================= */}
      <Modal visible={assignModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Washing Bay</Text>
              <TouchableOpacity onPress={() => { setAssignModalVisible(false); setSelectedBayToAssign(null); }}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {selectedOrderForAssign && (
              <View style={styles.orderSummarySnippet}>
                <Text style={styles.snippetOrderNum}>#{selectedOrderForAssign.orderNumber}</Text>
                <Text style={styles.snippetCustomer}>{selectedOrderForAssign.customerName}</Text>
                <Text style={styles.snippetPlate}>
                  {selectedOrderForAssign.vehiclePlate} • {selectedOrderForAssign.packageName}
                </Text>
              </View>
            )}

            <Text style={styles.selectBayHeading}>Select an Available Bay:</Text>

            {availableBays.length === 0 ? (
              <View style={styles.noBaysNotice}>
                <Text style={styles.noBaysText}>All washing bays are currently occupied.</Text>
                <Text style={[styles.noBaysText, { fontSize: 11, fontWeight: '500', marginTop: 4 }]}>
                  Please wait for an active wash service to complete before assigning.
                </Text>
              </View>
            ) : (
              <ScrollView
                style={styles.bayOptionsScrollView}
                contentContainerStyle={{ paddingBottom: 4 }}
                showsVerticalScrollIndicator={false}
                nestedScrollEnabled={true}
                keyboardShouldPersistTaps="handled"
              >
                <View style={styles.bayOptionsList}>
                  {availableBays.map((bay) => {
                    const isSelected = selectedBayToAssign === bay.id;
                    return (
                      <TouchableOpacity
                        key={bay.id}
                        style={[
                          styles.bayOptionItem,
                          isSelected && styles.bayOptionItemSelected,
                        ]}
                        onPress={() => setSelectedBayToAssign(bay.id)}
                        activeOpacity={0.8}
                      >
                        <View style={styles.bayOptionLeft}>
                          <View
                            style={[
                              styles.bayOptionDot,
                              isSelected && { backgroundColor: RED_BAY_COLORS.primary },
                            ]}
                          />
                          <Text
                            style={[
                              styles.bayOptionName,
                              isSelected && { color: RED_BAY_COLORS.primary, fontWeight: '900' },
                            ]}
                          >
                            {bay.name}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.assignPill,
                            isSelected
                              ? { backgroundColor: RED_BAY_COLORS.primary }
                              : { backgroundColor: '#F1F5F9' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.assignPillText,
                              isSelected ? { color: '#FFFFFF' } : { color: '#475569' },
                            ]}
                          >
                            {isSelected ? '✓ Selected' : 'Select'}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            )}

            <View style={styles.modalActionFooter}>
              {availableBays.length > 0 && (
                <TouchableOpacity
                  style={[
                    styles.confirmBayActionBtn,
                    (!selectedBayToAssign || isAssigning) && styles.confirmBayActionBtnDisabled,
                  ]}
                  disabled={!selectedBayToAssign || isAssigning}
                  onPress={() => selectedBayToAssign && handleConfirmAssign(selectedBayToAssign)}
                  activeOpacity={0.85}
                >
                  {isAssigning ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.confirmBayActionBtnText}>
                      {selectedBayToAssign
                        ? `Confirm ${availableBays.find((b) => b.id === selectedBayToAssign)?.name || 'Bay'} & Start Service`
                        : 'Choose an Available Bay Above'}
                    </Text>
                  )}
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => {
                  setAssignModalVisible(false);
                  setSelectedBayToAssign(null);
                }}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ================= MODAL: VIEW IN SERVICE ORDER ================= */}
      <Modal visible={viewModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxWidth: 480, borderRadius: 18, overflow: 'hidden' }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: '#F1F5F9', backgroundColor: '#FFFFFF' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: '#FEF2F2', alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="receipt-outline" size={18} color={RED_BAY_COLORS.primary} />
                </View>
                <View>
                  <Text style={{ fontSize: 16, fontWeight: '800', color: '#0F172A' }}>Order Operational Details</Text>
                  {selectedOrderForView && (
                    <Text style={{ fontSize: 12, fontWeight: '700', color: RED_BAY_COLORS.primary, marginTop: 1 }}>
                      #{selectedOrderForView.orderNumber}
                    </Text>
                  )}
                </View>
              </View>
              <TouchableOpacity
                onPress={() => setViewModalVisible(false)}
                style={{ width: 32, height: 32, borderRadius: 9, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name="close" size={18} color="#64748B" />
              </TouchableOpacity>
            </View>

            {selectedOrderForView && (() => {
              const isDealerForView = Boolean(
                (selectedOrderForView as any).isDealer ||
                (selectedOrderForView as any).dealerId ||
                (selectedOrderForView.customerName && (selectedOrderForView.customerName.toUpperCase() === 'UNIPRO' || selectedOrderForView.customerName.toUpperCase().includes('DEALER')))
              );
              const isCreditForView = Boolean(
                (selectedOrderForView.payMode && selectedOrderForView.payMode.trim().toUpperCase() === 'CREDIT') ||
                selectedOrderForView.paymentStatus === 'CREDIT'
              );
              const isCancelledView = selectedOrderForView.statusCode === 80 || selectedOrderForView.paymentStatus === 'CANCELLED';

              return (
                <ScrollView
                  style={{ maxHeight: 540 }}
                  contentContainerStyle={{ padding: 20, gap: 14 }}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {selectedOrderForView.assignedBayName && (
                    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }}>
                      <Ionicons name="water" size={12} color="#2563EB" />
                      <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#1D4ED8' }}>
                        ASSIGNED: {selectedOrderForView.assignedBayName}
                      </Text>
                    </View>
                  )}

                  {/* Order Info Card */}
                  <View style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12, overflow: 'hidden' }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '600', color: '#64748B' }}>Customer</Text>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>
                        {selectedOrderForView.customerName} ({isDealerForView ? 'Dealer' : (selectedOrderForView.customerMobile || 'Kiosk')})
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '600', color: '#64748B' }}>Vehicle</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View style={{ backgroundColor: '#E2E8F0', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 }}>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: '#0F172A' }}>{selectedOrderForView.vehiclePlate}</Text>
                        </View>
                        <Text style={{ fontSize: 12.5, fontWeight: '600', color: '#475569' }}>
                          {selectedOrderForView.vehicleTypeName || 'Sedan'}
                        </Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, gap: 12 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '600', color: '#64748B' }}>Package</Text>
                      <Text style={{ flex: 1, textAlign: 'right', fontSize: 13, fontWeight: '700', color: '#0F172A' }} numberOfLines={2}>
                        {selectedOrderForView.packageName}
                        <Text style={{ fontSize: 11.5, fontWeight: '600', color: '#64748B' }}>
                          {` • ${selectedOrderForView.serviceCategoryName || 'Car Wash'}`}
                        </Text>
                      </Text>
                    </View>
                  </View>

                  {(Boolean(selectedOrderForView.additionalServices) ||
                    (viewOrderAddonsSummary && viewOrderAddonsSummary.details.length > 0) ||
                    (selectedOrderForView.statusCode !== 70 &&
                      selectedOrderForView.statusCode !== 80 &&
                      selectedOrderForView.paymentStatus !== 'CANCELLED' &&
                      (selectedOrderForView.paymentStatus === 'PAID' || isCreditForView))) && (
                    <View style={{ gap: 8 }}>
                      <View style={{ width: '100%', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontSize: 13, fontWeight: '700', color: '#334155' }}>À La Carte Add-ons</Text>
                        {selectedOrderForView.statusCode !== 70 &&
                          selectedOrderForView.statusCode !== 80 &&
                          selectedOrderForView.paymentStatus !== 'CANCELLED' &&
                          (selectedOrderForView.paymentStatus === 'PAID' || isCreditForView) && (
                          <TouchableOpacity
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 4,
                              backgroundColor: '#ED0712',
                              paddingHorizontal: 11,
                              paddingVertical: 6,
                              borderRadius: 8,
                            }}
                            onPress={() => handleOpenAddServiceModal(selectedOrderForView, 'SELECT')}
                            activeOpacity={0.8}
                          >
                            <Ionicons name="add" size={14} color="#FFFFFF" />
                            <Text style={{ fontSize: 12, fontWeight: '800', color: '#FFFFFF' }}>Add Service</Text>
                          </TouchableOpacity>
                        )}
                      </View>

                      {(() => {
                        const addonDetails = viewOrderAddonsSummary?.details || [];
                        // Count PAID items from OrderAddonDetail so we don't duplicate them from AdditionalServices string
                        const paidDetailCounts = new Map<string, number>();
                        for (const d of addonDetails) {
                          if (d.paymentStatus === 'PAID') {
                            const key = `${d.addonName.trim().toLowerCase()}|${Number(d.lineTotal).toFixed(2)}`;
                            paidDetailCounts.set(key, (paidDetailCounts.get(key) || 0) + 1);
                          }
                        }

                        const originalAddons: Array<{ name: string; price: string | null }> = [];
                        if (selectedOrderForView.additionalServices) {
                          const remainingCounts = new Map(paidDetailCounts);
                          for (const svc of selectedOrderForView.additionalServices.split(/,\s*/).filter(Boolean)) {
                            const match = svc.match(/^(.*?)\s*\(\$?([0-9.]+)\)$/);
                            const rawName = (match ? match[1] : svc).replace(/\s+x\d+$/i, '').trim();
                            const priceStr = match ? Number(match[2]).toFixed(2) : null;
                            const key = priceStr ? `${rawName.toLowerCase()}|${priceStr}` : '';
                            const cnt = key ? (remainingCounts.get(key) || 0) : 0;
                            if (cnt > 0) {
                              remainingCounts.set(key, cnt - 1);
                            } else {
                              originalAddons.push({ name: match ? match[1].trim() : svc, price: priceStr });
                            }
                          }
                        }

                        if (originalAddons.length === 0 && addonDetails.length === 0) {
                          return (
                            <Text style={{ fontSize: 12, color: '#94A3B8', fontStyle: 'italic' }}>
                              No À La Carte add-ons yet. Tap "+ Add Service" to add extras.
                            </Text>
                          );
                        }

                        return (
                          <ScrollView
                            style={{ width: '100%', maxHeight: 185, backgroundColor: '#FFFBEB', borderRadius: 10, borderWidth: 1, borderColor: '#FDE68A' }}
                            contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8, gap: 6 }}
                            nestedScrollEnabled={true}
                            showsVerticalScrollIndicator={true}
                          >
                            {originalAddons.map((orig, idx) => (
                              <View key={`orig-${idx}`} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <View style={{ flex: 1 }}>
                                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>
                                    • {orig.name}
                                  </Text>
                                  <Text style={{ fontSize: 11, color: '#64748B' }}>
                                    Original Order Add-on
                                  </Text>
                                </View>
                                <View style={{ alignItems: 'flex-end' }}>
                                  {orig.price && (
                                    <Text style={{ fontSize: 13, fontWeight: '800', color: '#D97706' }}>
                                      +${orig.price}
                                    </Text>
                                  )}
                                  <Text style={{ fontSize: 10, fontWeight: '800', color: '#059669' }}>
                                    PAID ({isCreditForView ? 'CREDIT' : (selectedOrderForView.payMode || 'CASH')})
                                  </Text>
                                </View>
                              </View>
                            ))}

                            {addonDetails.map((item) => (
                              <View key={item.orderAddonId} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                                <View style={{ flex: 1 }}>
                                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>
                                    • {item.addonName} {item.quantity > 1 ? `× ${item.quantity}` : ''}
                                  </Text>
                                  <Text style={{ fontSize: 11, color: '#64748B' }}>
                                    Added by {item.addedBy} • {formatSgTime(item.createdDate, { hour: '2-digit', minute: '2-digit' })}
                                  </Text>
                                </View>
                                <View style={{ alignItems: 'flex-end' }}>
                                  <Text style={{ fontSize: 13, fontWeight: '800', color: '#D97706' }}>
                                    +${item.lineTotal.toFixed(2)}
                                  </Text>
                                  <Text style={{ fontSize: 10, fontWeight: '800', color: item.paymentStatus === 'PAID' ? '#059669' : '#DC2626' }}>
                                    {item.paymentStatus === 'PAID' ? `PAID (${item.payMode})` : 'PAY AT CLOSE'}
                                  </Text>
                                </View>
                              </View>
                            ))}

                            {viewOrderAddonsSummary && viewOrderAddonsSummary.pendingAddonTotal > 0 && (
                              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTopWidth: 1, borderTopColor: '#FDE68A' }}>
                                <Text style={{ fontSize: 12, fontWeight: '800', color: '#B45309' }}>
                                  Pending Add-on Balance: ${viewOrderAddonsSummary.pendingAddonTotal.toFixed(2)}
                                </Text>
                                <TouchableOpacity
                                  style={{ backgroundColor: '#0F172A', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 }}
                                  onPress={() => handleOpenAddServiceModal(selectedOrderForView, 'SETTLE_PENDING')}
                                >
                                  <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>Pay Now</Text>
                                </TouchableOpacity>
                              </View>
                            )}
                          </ScrollView>
                        );
                      })()}
                    </View>
                  )}

                  {/* Payment Summary Strip */}
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <View style={{ flex: 1, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 11, paddingHorizontal: 13, paddingVertical: 10 }}>
                      <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#64748B', letterSpacing: 0.4 }}>PAYMENT MODE</Text>
                      <Text style={{ fontSize: 13.5, fontWeight: '800', color: isCreditForView ? '#1D4ED8' : '#0F172A', marginTop: 2 }}>
                        {isCreditForView ? 'CREDIT (ACCOUNT)' : (selectedOrderForView.payMode || 'CASH')}
                      </Text>
                    </View>
                    <View
                      style={{
                        flex: 1.2,
                        backgroundColor: isCancelledView ? '#FEF2F2' : (isCreditForView ? '#EFF6FF' : (selectedOrderForView.paymentStatus === 'PAID' ? '#ECFDF5' : '#FFFBEB')),
                        borderWidth: 1,
                        borderColor: isCancelledView ? '#FECACA' : (isCreditForView ? '#BFDBFE' : (selectedOrderForView.paymentStatus === 'PAID' ? '#A7F3D0' : '#FDE68A')),
                        borderRadius: 11,
                        paddingHorizontal: 13,
                        paddingVertical: 10,
                      }}
                    >
                      <Text style={{ fontSize: 10.5, fontWeight: '700', color: '#64748B', letterSpacing: 0.4 }}>STATUS & TOTAL</Text>
                      <Text
                        style={{
                          fontSize: 13.5,
                          fontWeight: '800',
                          marginTop: 2,
                          color: isCancelledView ? '#DC2626' : (isCreditForView ? '#1D4ED8' : (selectedOrderForView.paymentStatus === 'PAID' ? '#059669' : '#D97706')),
                        }}
                      >
                        {isCancelledView ? 'CANCELLED' : (isCreditForView ? 'CREDIT' : selectedOrderForView.paymentStatus)} • ${selectedOrderForView.totalAmount.toFixed(2)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.viewActions}>
                    {/* Manual Confirm Payment & Cancel Order: displayed for unpaid orders awaiting payment */}
                    {!isCreditForView && selectedOrderForView.paymentStatus !== 'PAID' &&
                      selectedOrderForView.statusCode !== 80 &&
                      selectedOrderForView.paymentStatus !== 'CANCELLED' &&
                      (selectedOrderForView.statusCode == null || selectedOrderForView.statusCode <= 20) && (
                      <View style={{ flexDirection: 'row', gap: 10, width: '100%' }}>
                        <TouchableOpacity
                          style={{
                            flex: 1,
                            height: 44,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: '#E2E8F0',
                            backgroundColor: '#FFFFFF',
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingHorizontal: 12,
                          }}
                          onPress={() => handleCancelOrder(selectedOrderForView)}
                          activeOpacity={0.75}
                        >
                          <Ionicons name="close-circle-outline" size={16} color="#64748B" style={{ marginRight: 6 }} />
                          <Text style={{ fontSize: 13, fontWeight: '600', color: '#475569' }}>Cancel Order</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={{
                            flex: 1.4,
                            height: 44,
                            borderRadius: 10,
                            backgroundColor: '#ED0712',
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingHorizontal: 16,
                          }}
                          onPress={() => {
                            const target = selectedOrderForView;
                            setViewModalVisible(false);
                            handleOpenPaymentModal(target);
                          }}
                          activeOpacity={0.8}
                        >
                          <Ionicons name="card-outline" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                          <Text style={{ fontSize: 13, fontWeight: '700', color: '#FFFFFF' }}>Collect Payment</Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {/* If Credit Account OR Paid & Waiting for bay assignment: Show Select Bay button */}
                    {selectedOrderForView.statusCode !== 80 &&
                      selectedOrderForView.paymentStatus !== 'CANCELLED' &&
                      (isCreditForView || selectedOrderForView.paymentStatus === 'PAID' || (selectedOrderForView.statusCode != null && selectedOrderForView.statusCode >= 30)) &&
                      !selectedOrderForView.assignedBayId &&
                      (selectedOrderForView.statusCode == null || selectedOrderForView.statusCode <= 40) && (
                      <TouchableOpacity
                        style={[styles.completeWashBtn, { backgroundColor: RED_BAY_COLORS.primary }]}
                        onPress={() => {
                          const orderToAssign = selectedOrderForView;
                          setViewModalVisible(false);
                          handleOpenAssignModal(orderToAssign);
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.completeWashText}>💧 Select Bay & Start Service</Text>
                      </TouchableOpacity>
                    )}

                    {/* If In Service (bay assigned, service ongoing): Show Complete Service button */}
                    {(selectedOrderForView.statusCode === 50 ||
                      (selectedOrderForView.assignedBayId && (selectedOrderForView.statusCode === 40 || selectedOrderForView.status === 'IN_SERVICE'))) && (
                      <TouchableOpacity
                        style={styles.completeWashBtn}
                        onPress={() => handleCompleteOrder(selectedOrderForView)}
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityLabel="Complete Service"
                      >
                        <Text style={styles.completeWashText}>✓ Complete Service</Text>
                      </TouchableOpacity>
                    )}

                    {selectedOrderForView.statusCode === 60 && (() => {
                      const numericViewId = selectedOrderForView.orderId || Number(selectedOrderForView.id);
                      const completedAtMs = (selectedOrderForView as any).completedDate
                        ? new Date((selectedOrderForView as any).completedDate).getTime()
                        : 0;
                      const hasPostCompletionAddon = Boolean(
                        completedAtMs > 0 &&
                          viewOrderAddonsSummary?.details?.some(
                            (d) => new Date(d.createdDate).getTime() > completedAtMs
                          )
                      );
                      const canSendToBay = Boolean(ordersWithNewAddons[numericViewId] || hasPostCompletionAddon);

                      return (
                        <View style={{ gap: 10, width: '100%' }}>
                          {canSendToBay && (
                            <TouchableOpacity
                              style={[styles.completeWashBtn, { backgroundColor: '#0284C7' }]}
                              onPress={() => {
                                const orderToAssign = selectedOrderForView;
                                setViewModalVisible(false);
                                handleOpenAssignModal(orderToAssign);
                              }}
                              activeOpacity={0.8}
                            >
                              <Text style={styles.completeWashText}>💧 Send to Bay</Text>
                            </TouchableOpacity>
                          )}

                          <TouchableOpacity
                            style={styles.closeOrderBtn}
                            onPress={() => handleCloseOrder(selectedOrderForView)}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.closeOrderText}>Close Order & Handover</Text>
                          </TouchableOpacity>
                        </View>
                      );
                    })()}

                    {/* If Order is already Closed (StatusCode 70) */}
                    {selectedOrderForView.statusCode === 70 && (
                      <View style={{ alignItems: 'center', width: '100%', marginTop: 8 }}>
                        <View style={{ backgroundColor: '#F0FDF4', paddingVertical: 8, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1, borderColor: '#BBF7D0', marginBottom: 12 }}>
                          <Text style={{ color: '#16A34A', fontWeight: '700', fontSize: 13 }}>✓ Service Completed & Order Closed</Text>
                        </View>
                      </View>
                    )}

                    {/* If Order is Cancelled (StatusCode 80) */}
                    {(selectedOrderForView.statusCode === 80 || selectedOrderForView.paymentStatus === 'CANCELLED') && (
                      <View style={{ alignItems: 'center', width: '100%', marginTop: 8 }}>
                        <View style={{ backgroundColor: '#FEF2F2', paddingVertical: 8, paddingHorizontal: 16, borderRadius: 10, borderWidth: 1, borderColor: '#FEE2E2', marginBottom: 12 }}>
                          <Text style={{ color: '#DC2626', fontWeight: '700', fontSize: 13 }}>✕ Order Cancelled</Text>
                        </View>
                      </View>
                    )}
                  </View>
              </ScrollView>
            );
            })()}
          </View>
        </View>
      </Modal>

      {/* ================= MODAL: CUSTOM CANCEL ORDER CONFIRMATION ================= */}
      <Modal
        visible={cancelConfirmModalVisible && !!orderToCancel}
        transparent={true}
        animationType="fade"
        onRequestClose={() => {
          if (!isCancellingOrder) {
            setCancelConfirmModalVisible(false);
            setOrderToCancel(null);
          }
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.cancelModalCard}>
            {/* Red Warning Header Icon */}
            <View style={styles.cancelWarningIconCircle}>
              <Ionicons name="trash-outline" size={32} color="#DC2626" />
            </View>

            {/* Modal Title & Text */}
            <Text style={styles.cancelModalTitle}>Cancel Order?</Text>
            <Text style={styles.cancelModalSubtitle}>
              Are you sure you want to cancel this order? It will be removed from the active queue and marked as Cancelled.
            </Text>

            {/* Order Preview Badge */}
            {orderToCancel && (
              <View style={styles.cancelOrderDetailsBox}>
                <View style={styles.cancelDetailRow}>
                  <Text style={styles.cancelDetailLabel}>ORDER NO</Text>
                  <Text style={[styles.cancelDetailValue, { color: RED_BAY_COLORS.primary, fontWeight: '900' }]}>
                    #{orderToCancel.orderNumber || orderToCancel.orderId}
                  </Text>
                </View>
                <View style={styles.cancelDetailRow}>
                  <Text style={styles.cancelDetailLabel}>CUSTOMER</Text>
                  <Text style={styles.cancelDetailValue} numberOfLines={1}>
                    {(orderToCancel.customerName && orderToCancel.customerName !== 'Walk-in Customer') ? orderToCancel.customerName : 'Walk-in'}
                  </Text>
                </View>
                <View style={styles.cancelDetailRow}>
                  <Text style={styles.cancelDetailLabel}>VEHICLE</Text>
                  <Text style={styles.cancelDetailValue}>
                    {orderToCancel.vehiclePlate || 'WALK-IN'}
                  </Text>
                </View>
                <View style={[styles.cancelDetailRow, { borderBottomWidth: 0, paddingBottom: 0 }]}>
                  <Text style={styles.cancelDetailLabel}>TOTAL AMOUNT</Text>
                  <Text style={[styles.cancelDetailValue, { color: '#0F172A', fontWeight: '900', fontSize: 15 }]}>
                    ${(orderToCancel.totalAmount || 0).toFixed(2)}
                  </Text>
                </View>
              </View>
            )}

            {/* Action Buttons: Keep Order vs Yes, Cancel Order */}
            <View style={styles.cancelModalButtonsRow}>
              <TouchableOpacity
                style={styles.cancelDismissButton}
                onPress={() => {
                  setCancelConfirmModalVisible(false);
                  setOrderToCancel(null);
                }}
                disabled={isCancellingOrder}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelDismissButtonText}>No, Keep Order</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.cancelConfirmDestructiveButton}
                onPress={executeCancellation}
                disabled={isCancellingOrder}
                activeOpacity={0.85}
              >
                {isCancellingOrder ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="close-circle-outline" size={17} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.cancelConfirmDestructiveButtonText}>Yes, Cancel Order</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ================= MODAL: AUDIT STATUS HISTORY ================= */}
      <Modal visible={historyModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxWidth: 600 }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Order Status Audit Trail</Text>
                <Text style={{ fontSize: 11, color: '#64748B', marginTop: 2 }}>
                  Order #{historyOrderNo}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setHistoryModalVisible(false)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {loadingHistory ? (
              <View style={{ padding: 40, alignItems: 'center' }}>
                <ActivityIndicator size="large" color={RED_BAY_COLORS.primary} />
                <Text style={{ marginTop: 10, fontSize: 12, color: '#64748B' }}>
                  Loading status history from database...
                </Text>
              </View>
            ) : orderHistoryList.length === 0 ? (
              <View style={{ padding: 30, alignItems: 'center' }}>
                <Text style={{ color: '#64748B', fontSize: 13 }}>No status history records found.</Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 360, marginVertical: 10 }} nestedScrollEnabled={true} keyboardShouldPersistTaps="handled">
                {orderHistoryList.map((hist, i) => (
                  <View key={hist.historyId || i} style={styles.historyRow}>
                    <View style={styles.historyBadge}>
                      <Text style={styles.historyBadgeText}>
                        {hist.oldStatusCode != null ? `${hist.oldStatusCode} → ${hist.newStatusCode}` : `${hist.newStatusCode}`}
                      </Text>
                    </View>
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      {(() => {
                        const isCreditStep = Boolean(
                          (hist.newStatusName === 'PAID' || hist.newStatusCode === 30 || hist.newStatusName === 'CREDIT') && (
                            (hist.remarks && hist.remarks.toLowerCase().includes('credit')) ||
                            (hist.changedBy && hist.changedBy.toUpperCase().includes('DEALER'))
                          )
                        );
                        return (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={[styles.historyStatusName, isCreditStep && { color: '#2563EB' }]}>
                              {isCreditStep ? 'CREDIT' : hist.newStatusName}
                            </Text>
                            {isCreditStep && (
                              <View style={{ backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4 }}>
                                <Text style={{ fontSize: 9, fontWeight: '800', color: '#1D4ED8' }}>DEALER ACCOUNT</Text>
                              </View>
                            )}
                          </View>
                        );
                      })()}
                      {hist.remarks && (
                        <Text style={styles.historyRemarks}>{hist.remarks}</Text>
                      )}
                      <Text style={styles.historyMeta}>
                        Changed by <Text style={{ fontWeight: '700' }}>{hist.changedBy}</Text> • {formatSgDateTime(hist.changedDate)}
                      </Text>
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}

            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setHistoryModalVisible(false)}
            >
              <Text style={styles.modalCancelText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ================= MODAL: NOTIFICATIONS ================= */}
      <Modal visible={notificationModalVisible} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxWidth: 520 }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 18 }}>🔔</Text>
                <Text style={styles.modalTitle}>Notifications</Text>
              </View>
              <TouchableOpacity onPress={() => setNotificationModalVisible(false)}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 380, marginVertical: 10 }} nestedScrollEnabled={true} keyboardShouldPersistTaps="handled">
              {/* Kiosk Customer Help Requests */}
              {activeHelpAlerts.length > 0 && (
                <View style={styles.notificationCardSiren}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <Text style={styles.notificationCardTitleSiren}>
                      🚨 KIOSK CUSTOMER ASSISTANCE NEEDED ({activeHelpAlerts.length})
                    </Text>
                  </View>
                  {activeHelpAlerts.map((alert) => (
                    <View key={alert.id} style={styles.notificationItemRow}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                          <Text style={[styles.notificationItemHeading, { color: '#B91C1C', fontWeight: '800' }]}>
                            {alert.location}
                          </Text>
                          <Text style={{ fontSize: 11, color: '#94A3B8' }}>•</Text>
                          <View style={{ backgroundColor: '#FEE2E2', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4 }}>
                            <Text style={{ fontSize: 10, fontWeight: '700', color: '#DC2626' }}>{alert.step}</Text>
                          </View>
                        </View>
                        <Text style={styles.notificationItemSub}>{alert.message}</Text>
                        <Text style={styles.notificationItemMeta}>
                          Requested at {formatSgTime(alert.timestamp, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={[styles.notificationActionBtn, { backgroundColor: '#E60012' }]}
                        onPress={async () => {
                          await resolveHelpRequest(alert.id);
                          setActiveHelpAlerts((prev) => prev.filter((a) => a.id !== alert.id));
                          if (latestHelpAlert?.id === alert.id) setLatestHelpAlert(null);
                        }}
                      >
                        <Text style={styles.notificationActionBtnText}>Acknowledge</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              {orders.filter((o) => o.statusCode === 30 || (o.paymentStatus === 'PAID' && !o.assignedBayId)).length > 0 && (
                <View style={styles.notificationCardUrgent}>
                  <Text style={styles.notificationCardTitle}>⚠️ Action Required: Bay Assignment</Text>
                  {orders
                    .filter((o) => o.statusCode === 30 || (o.paymentStatus === 'PAID' && !o.assignedBayId))
                    .map((o) => (
                      <View key={o.id} style={styles.notificationItemRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.notificationItemHeading}>
                            Order #{o.orderNumber} • {o.vehiclePlate} ({o.customerName})
                          </Text>
                          <Text style={styles.notificationItemSub}>
                            Payment confirmed ($ {o.totalAmount.toFixed(2)}) - waiting for bay assignment
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={styles.notificationActionBtn}
                          onPress={() => {
                            setNotificationModalVisible(false);
                            handleOpenAssignModal(o);
                          }}
                        >
                          <Text style={styles.notificationActionBtnText}>Select Bay</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                </View>
              )}

              {orders.filter((o) => o.statusCode === 50 || o.status === 'IN_SERVICE').length > 0 && (
                <View style={styles.notificationCardInfo}>
                  <Text style={styles.notificationCardTitle}>💧 Active In-Service Washes</Text>
                  {orders
                    .filter((o) => o.statusCode === 50 || o.status === 'IN_SERVICE')
                    .map((o) => (
                      <View key={o.id} style={styles.notificationItemRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.notificationItemHeading}>
                            {o.assignedBayName || `Bay ${o.assignedBayId || '?'}`} • Order #{o.orderNumber} ({o.vehiclePlate})
                          </Text>
                          <Text style={styles.notificationItemSub}>
                            {o.packageName} in progress • Started: {o.createdAt}
                          </Text>
                        </View>
                        <TouchableOpacity
                          style={[styles.notificationActionBtn, { backgroundColor: '#0284C7' }]}
                          onPress={() => {
                            setNotificationModalVisible(false);
                            handleOpenViewModal(o);
                          }}
                        >
                          <Text style={styles.notificationActionBtnText}>View</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                </View>
              )}

              {activeHelpAlerts.length === 0 &&
                orders.filter((o) => o.statusCode === 30 || (o.paymentStatus === 'PAID' && !o.assignedBayId)).length === 0 &&
                orders.filter((o) => o.statusCode === 50 || o.status === 'IN_SERVICE').length === 0 && (
                  <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 32 }}>
                    <Ionicons name="notifications-off-outline" size={36} color="#94A3B8" />
                    <Text style={{ fontSize: 14, fontWeight: '700', color: '#64748B', marginTop: 8 }}>
                      No new notifications
                    </Text>
                    <Text style={{ fontSize: 12, color: '#94A3B8', marginTop: 2 }}>
                      All orders and service bays are up to date.
                    </Text>
                  </View>
                )}
            </ScrollView>

            <TouchableOpacity
              style={styles.modalCancelBtn}
              onPress={() => setNotificationModalVisible(false)}
            >
              <Text style={styles.modalCancelText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ================= MODAL: DAY MANAGEMENT POPUP ================= */}
      <SimpleDayModal
        onViewHistory={() => {
          handleSelectTab('HISTORY');
        }}
      />

      {/* ================= MODAL: PAYMENT CHECKOUT (YEAHPAY & CASH) ================= */}
      <PaymentModal
        visible={paymentModalVisible}
        order={selectedOrderForPayment}
        onClose={() => {
          setPaymentModalVisible(false);
          setSelectedOrderForPayment(null);
        }}
        onConfirmPayment={handlePaymentCompleted}
        currentLanguage="EN"
        cashierName={cashierName}
      />

      {/* ================= MODAL: ADD ADDITIONAL SERVICES & COMBINED PAYMENT ================= */}
      <AddServiceModal
        visible={addServiceModalVisible}
        order={selectedOrderForAddService}
        initialMode={addServiceModalMode}
        onClose={() => {
          setAddServiceModalVisible(false);
          setSelectedOrderForAddService(null);
          setPendingCloseAfterAddons(null);
        }}
        onSuccess={async (_msg, settledAtClose) => {
          const orderToClose = settledAtClose ? pendingCloseAfterAddons : null;
          const addedOrder = selectedOrderForAddService;
          setAddServiceModalVisible(false);
          setSelectedOrderForAddService(null);
          setPendingCloseAfterAddons(null);
          if (orderToClose) {
            await handleCloseOrder(orderToClose, true);
          } else {
            if (addedOrder && addedOrder.statusCode === 60) {
              const numericId = addedOrder.orderId || Number(addedOrder.id);
              if (numericId) {
                setOrdersWithNewAddons((prev) => ({ ...prev, [numericId]: true }));
              }
            }
            await loadOrders(false);
          }
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  navbarCustomerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  navbarSyncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 8,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  navbarRedSquareBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer', transition: 'all 0.15s ease' } as any) : {}),
  },
  navbarSyncBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 0.3,
  },
  navbarActiveOrdersBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ED0712',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  navbarActiveOrdersBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  screenContainer: {
    flex: 1,
    backgroundColor: '#F4F7FB',
    ...(Platform.OS === 'web'
      ? {
          height: '100vh' as any,
          minHeight: '100vh' as any,
          width: '100vw' as any,
          overflow: 'hidden' as any,
        }
      : {}),
  },
  mainPane: {
    flex: 1,
    backgroundColor: '#F4F7FB',
  },
  // Slide-out Drawer Styles
  sidebarOverlayContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    flexDirection: 'row',
  },
  sidebarBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
  },
  sidebarDrawerWrapper: {
    width: 220,
    height: '100%',
    zIndex: 10000,
    position: 'relative',
    backgroundColor: '#FFFFFF',
    borderTopRightRadius: 14,
    borderBottomRightRadius: 14,
    overflow: 'hidden',
    ...makeShadow('#000000', { width: 4, height: 0 }, 0.12, 16, 20),
  },
  closeDrawerBtn: {
    position: 'absolute',
    top: 14,
    right: 12,
    zIndex: 10002,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeDrawerIcon: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  mainContent: {
    padding: 24,
    paddingBottom: 48,
    alignItems: 'center',
    width: '100%',
  },
  ordersContentWrapper: {
    width: '100%',
    maxWidth: 1400,
  },
  todayHeaderSection: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  todayTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: -0.5,
  },
  todaySubtitle: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 2,
  },
  historyTag: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  historyTagText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.5,
  },
  activeDayTag: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#86EFAC',
  },
  activeDayTagText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#15803D',
    letterSpacing: 0.5,
  },
  closedDayTag: {
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  closedDayTagText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B91C1C',
    letterSpacing: 0.5,
  },
  returnActiveBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  returnActiveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12.5,
  },
  historyShortcutBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  historyShortcutBtnText: {
    color: '#334155',
    fontWeight: '700',
    fontSize: 12.5,
  },
  summaryCardsRow: {
    flexDirection: 'row',
    gap: 16,
    marginBottom: 20,
    flexWrap: 'wrap',
  },
  summaryCard: {
    flex: 1,
    minWidth: 160,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 18,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderColor: '#E8EEF5',
    position: 'relative',
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 6px 20px -4px rgba(15, 23, 42, 0.06), 0 2px 6px -1px rgba(15, 23, 42, 0.03)',
          transition: 'all 0.2s ease',
        } as any)
      : { elevation: 3 }),
  },
  summaryAccentBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3.5,
  },
  summaryDecorGlow: {
    position: 'absolute',
    right: -24,
    bottom: -24,
    width: 88,
    height: 88,
    borderRadius: 44,
    opacity: 0.45,
    pointerEvents: 'none' as any,
  },
  summaryCardInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    zIndex: 2,
  },
  summaryTextCol: {
    flex: 1,
    justifyContent: 'center',
  },
  summaryTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  summaryIconBadge: {
    width: 46,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  summaryCardLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#64748B',
    textTransform: 'uppercase',
    letterSpacing: 0.9,
    marginBottom: 3,
  },
  summaryCardValue: {
    fontSize: 27,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: -0.6,
    lineHeight: 31,
  },
  summaryCardSubtext: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94A3B8',
    marginTop: 2,
  },
  summaryCornerArrow: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },
  summaryActiveDot: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 8,
    height: 8,
    borderRadius: 4,
    zIndex: 3,
  },
  summaryCardClickable: {
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  summaryCardValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bayButtonBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
    borderWidth: 1,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  bayButtonBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#2563EB',
    letterSpacing: 0.3,
  },
  summaryCardHintPill: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryCardHintPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  summaryCardActiveFilter: {
    borderColor: RED_BAY_COLORS.primary,
    borderWidth: 1.5,
  },
  summaryCardActiveRed: {
    borderColor: '#FCA5A5',
    borderWidth: 1.5,
    backgroundColor: '#FFFCFC',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 8px 24px -4px rgba(237, 7, 18, 0.14), 0 2px 6px -1px rgba(237, 7, 18, 0.06)',
        } as any)
      : { elevation: 4 }),
  },
  summaryCardActiveBlue: {
    borderColor: '#93C5FD',
    borderWidth: 1.5,
    backgroundColor: '#F8FBFF',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 8px 24px -4px rgba(37, 99, 235, 0.14), 0 2px 6px -1px rgba(37, 99, 235, 0.06)',
        } as any)
      : { elevation: 4 }),
  },
  summaryCardActiveGreen: {
    borderColor: '#6EE7B7',
    borderWidth: 1.5,
    backgroundColor: '#F7FEFA',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 8px 24px -4px rgba(5, 150, 105, 0.14), 0 2px 6px -1px rgba(5, 150, 105, 0.06)',
        } as any)
      : { elevation: 4 }),
  },
  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  modalBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    width: '100%',
    maxWidth: 480,
    maxHeight: '88%',
    padding: 22,
    overflow: 'hidden',
    ...makeShadow('#000000', { width: 0, height: 10 }, 0.15, 20, 8),
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 12,
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#0F172A',
  },
  modalCloseText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#64748B',
  },
  orderSummarySnippet: {
    backgroundColor: '#F8FAFC',
    padding: 12,
    borderRadius: 10,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  snippetOrderNum: {
    fontSize: 12,
    fontWeight: '800',
    color: RED_BAY_COLORS.primary,
    fontFamily: 'monospace',
  },
  snippetCustomer: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
    marginTop: 2,
  },
  snippetPlate: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  selectBayHeading: {
    fontSize: 12,
    fontWeight: '800',
    color: '#64748B',
    marginBottom: 10,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  noBaysNotice: {
    padding: 20,
    backgroundColor: '#FFFBEB',
    borderRadius: 10,
    alignItems: 'center',
    marginBottom: 14,
  },
  noBaysText: {
    fontSize: 13,
    color: '#B45309',
    fontWeight: '700',
  },
  bayOptionsScrollView: {
    maxHeight: 220,
    marginBottom: 10,
  },
  bayOptionsList: {
    gap: 8,
  },
  bayOptionItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    cursor: 'pointer' as any,
  },
  bayOptionItemSelected: {
    borderColor: RED_BAY_COLORS.primary,
    backgroundColor: '#FEF2F2',
  },
  bayOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bayOptionDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#10B981',
  },
  bayOptionName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  assignPill: {
    backgroundColor: RED_BAY_COLORS.primary,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 20,
  },
  assignPillText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 11,
  },
  modalActionFooter: {
    marginTop: 4,
  },
  confirmBayActionBtn: {
    backgroundColor: RED_BAY_COLORS.primary,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    cursor: 'pointer' as any,
  },
  confirmBayActionBtnDisabled: {
    backgroundColor: '#CBD5E1',
    cursor: 'not-allowed' as any,
  },
  confirmBayActionBtnText: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 14,
    letterSpacing: 0.2,
  },
  modalCancelBtn: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#475569',
  },
  viewBody: {
    gap: 10,
  },
  inServiceBadge: {
    backgroundColor: '#E0F2FE',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 6,
    alignSelf: 'flex-start',
    marginBottom: 6,
  },
  inServiceBadgeText: {
    fontSize: 11,
    fontWeight: '900',
    color: '#0284C7',
  },
  viewInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 3,
  },
  viewLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '700',
  },
  viewVal: {
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '700',
  },
  viewActions: {
    marginTop: 16,
    gap: 8,
  },
  completeWashBtn: {
    backgroundColor: '#059669',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  completeWashText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  closeOrderBtn: {
    backgroundColor: '#475569',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  closeOrderText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  cancelOrderBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
    paddingVertical: 12,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  cancelOrderBtnText: {
    color: '#DC2626',
    fontWeight: '800',
    fontSize: 13,
  },
  // Audit History
  historyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  historyBadge: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  historyBadgeText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#0F172A',
    fontFamily: 'monospace',
  },
  historyStatusName: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
  },
  historyRemarks: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
  },
  historyMeta: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 4,
  },
  // Notifications Modal Styles
  notificationCardUrgent: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  notificationCardInfo: {
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  notificationCardDefault: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  notificationCardTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  notificationItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0,0,0,0.05)',
    gap: 8,
  },
  notificationItemHeading: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  notificationItemSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  notificationActionBtn: {
    backgroundColor: RED_BAY_COLORS.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    cursor: 'pointer' as any,
  },
  notificationActionBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 11,
  },
  notificationCardSiren: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#DC2626',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  notificationCardTitleSiren: {
    fontSize: 12,
    fontWeight: '900',
    color: '#B91C1C',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  notificationItemMeta: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 2,
    fontFamily: 'monospace',
  },
  // Floating Toast Pop-up Styles for Kiosk Help (Centered at top)
  helpToastContainer: {
    position: 'absolute',
    top: 76,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 9999,
    pointerEvents: 'box-none' as any,
  },
  helpToastCard: {
    width: 420,
    maxWidth: '92%',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.1), 0 4px 10px -2px rgba(15, 23, 42, 0.04)',
          animationKeyframes: 'slideDownCenter',
          animationDuration: '0.25s',
          animationTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
        } as any)
      : {}),
  },
  helpToastRedStrip: {
    width: 4,
    backgroundColor: '#DC2626',
  },
  helpToastContent: {
    flex: 1,
    paddingTop: 12,
  },
  helpToastTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 12,
  },
  helpToastIconWrapper: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  helpToastSirenIcon: {
    fontSize: 18,
  },
  helpToastTextCol: {
    flex: 1,
  },
  helpToastBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  helpToastTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  helpToastBadge: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  helpToastBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  helpToastLocation: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginTop: 2,
  },
  helpToastStep: {
    color: '#64748B',
    fontWeight: '700',
  },
  helpToastMessage: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 2,
  },
  helpToastCloseBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer' as any,
  },
  helpToastCloseIcon: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  helpToastProgressTrack: {
    height: 3,
    backgroundColor: '#FEE2E2',
    width: '100%',
    overflow: 'hidden',
  },
  helpToastProgressBar: {
    height: '100%',
    backgroundColor: '#DC2626',
    width: '100%',
    ...(Platform.OS === 'web'
      ? ({
          animationKeyframes: 'shrinkProgress',
          animationDuration: '5s',
          animationTimingFunction: 'linear',
          animationFillMode: 'forwards',
          transformOrigin: 'left',
        } as any)
      : {}),
  },

  /* Kiosk New Order Pop-up Notification Styles */
  orderToastContainer: {
    position: 'absolute',
    top: 64,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 9999,
    pointerEvents: 'box-none' as any,
  },
  orderToastCard: {
    width: '92%',
    maxWidth: 580,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    flexDirection: 'row',
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 16px 36px -4px rgba(15, 23, 42, 0.22), 0 6px 14px -2px rgba(0, 0, 0, 0.08)',
          animationKeyframes: 'slideDownCenter',
          animationDuration: '0.35s',
          animationTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
        } as any)
      : makeShadow('#000000', { width: 0, height: 8 }, 0.18, 18, 5)),
  },
  orderToastStrip: {
    width: 6,
    backgroundColor: '#22C55E',
  },
  orderToastContent: {
    flex: 1,
    paddingTop: 12,
  },
  orderToastTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 12,
  },
  orderToastIconWrapper: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  orderToastIcon: {
    fontSize: 22,
  },
  orderToastTextCol: {
    flex: 1,
  },
  orderToastBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  orderToastTitle: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.2,
  },
  orderToastBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  orderToastBadgeText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  orderToastDetails: {
    fontSize: 12.5,
    color: '#475569',
    marginBottom: 6,
  },
  orderToastOrderNo: {
    fontWeight: '900',
    color: '#0F172A',
  },
  orderToastPlate: {
    fontWeight: '900',
    color: '#2563EB',
  },
  orderToastCustomer: {
    fontWeight: '700',
    color: '#334155',
  },
  orderToastSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  orderToastPkg: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    maxWidth: 180,
  },
  orderToastAmount: {
    fontSize: 13,
    fontWeight: '900',
    color: '#0F172A',
  },
  orderToastPayPill: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
  },
  orderToastPayPillText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  orderToastCloseBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
    cursor: 'pointer' as any,
  },
  orderToastCloseIcon: {
    fontSize: 12,
    fontWeight: '800',
    color: '#64748B',
  },
  orderToastProgressTrack: {
    height: 3,
    backgroundColor: '#F1F5F9',
    width: '100%',
    overflow: 'hidden',
  },
  orderToastProgressBar: {
    height: '100%',
    width: '100%',
    backgroundColor: '#22C55E',
    ...(Platform.OS === 'web'
      ? ({
          animationKeyframes: 'shrinkProgress',
          animationDuration: '8s',
          animationTimingFunction: 'linear',
          animationFillMode: 'forwards',
          transformOrigin: 'left',
        } as any)
      : {}),
  },

  // Custom Cancel Order Confirmation Dialog Styles
  cancelModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    width: '100%',
    maxWidth: 420,
    padding: 24,
    alignItems: 'center',
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 20px 40px rgba(0, 0, 0, 0.25)' } as any)
      : { elevation: 8 }),
  },
  cancelWarningIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  cancelModalTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0F172A',
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  cancelModalSubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
    paddingHorizontal: 8,
  },
  cancelOrderDetailsBox: {
    width: '100%',
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    marginTop: 18,
    gap: 8,
  },
  cancelDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  cancelDetailLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#94A3B8',
    letterSpacing: 0.5,
  },
  cancelDetailValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
    maxWidth: 220,
    textAlign: 'right',
  },
  cancelModalButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    marginTop: 20,
  },
  cancelDismissButton: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  cancelDismissButtonText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#475569',
  },
  cancelConfirmDestructiveButton: {
    flex: 1.25,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          boxShadow: '0 4px 12px rgba(220, 38, 38, 0.3)',
        } as any)
      : { elevation: 3 }),
  },
  cancelConfirmDestructiveButtonText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
