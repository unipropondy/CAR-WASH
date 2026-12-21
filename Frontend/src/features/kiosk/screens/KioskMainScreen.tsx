import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { View, StyleSheet, Alert, Platform } from 'react-native';
import { Page1UserTypeScreen } from './Page1UserTypeScreen';
import { DealerChooseScreen } from './DealerChooseScreen';
import { DealerPasswordScreen } from './DealerPasswordScreen';
import { Page2VehicleScreen } from './Page2VehicleScreen';
import { Page3ServiceScreen } from './Page3ServiceScreen';
import { Page4DetailsScreen } from './Page4DetailsScreen';
import { Page5PaymentScreen } from './Page5PaymentScreen';
import { DealerCreditConfirmScreen } from './DealerCreditConfirmScreen';
import { Page6SuccessScreen } from './Page6SuccessScreen';
import { KioskPromotionSlideshow } from '../components/KioskPromotionSlideshow';
import { InactivityPromptModal } from '../components/InactivityPromptModal';
import { 
  KioskPage, 
  KioskUserType, 
  DealerOption, 
  VehicleOption, 
  ServiceCategory, 
  ServicePackage, 
  CustomerDetails, 
  PaymentMode, 
  KioskOrder 
} from '../types/kiosk.types';
import { createCarWashOrder, updateOrderPayment, CreatedOrderResponse } from '../../../services/carwashOrderApi';
import { broadcastNewKioskOrder } from '../../../services/kioskOrderNotificationService';
import { fetchCompanySettings, getCachedGstRate } from '../../../services/companySettingsApi';
import { 
  saveKioskSession, 
  loadKioskSession, 
  clearKioskSession 
} from '../store/kioskSessionStorage';
import { StaffPosLoginModal } from '../components/StaffPosLoginModal';
import { AuthenticatedUser } from '../../../types/auth.types';
import { getRouteForUserGroup } from '../../auth/utils/userGroupRouting';
import { fetchVehicleTypes } from '../../../services/vehicleApi';
import { fetchServiceCategories } from '../../../services/categoryApi';
import { fetchPackagesByCategory } from '../../../services/packageApi';
import { fetchAllDealers } from '../../../services/dealerApi';

interface KioskMainScreenProps {
  onExitToPos?: () => void;
  initialPage?: KioskPage;
  initialUserType?: KioskUserType;
  currentRoute?: string;
  onNavigateScreen?: (route: string) => void;
}

export const KioskMainScreen: React.FC<KioskMainScreenProps> = ({ 
  onExitToPos,
  initialPage = 'PAGE_1_USER_TYPE',
  initialUserType = 'CUSTOMER',
  currentRoute,
  onNavigateScreen,
}) => {
  const savedSession = useMemo(() => loadKioskSession(), []);

  const [currentPage, setCurrentPage] = useState<KioskPage>(initialPage);
  const [userType, setUserType] = useState<KioskUserType>(savedSession?.userType || initialUserType);

  // Dealer Specific State
  const [selectedDealer, setSelectedDealer] = useState<DealerOption | undefined>(savedSession?.selectedDealer);
  const [isDealerAuthenticated, setIsDealerAuthenticated] = useState<boolean>(savedSession?.isDealerAuthenticated || false);

  // Common Vehicle, Service & Customer Selections State
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleOption | undefined>(savedSession?.selectedVehicle);
  const [selectedVehicleTypeId, setSelectedVehicleTypeId] = useState<number | undefined>(savedSession?.selectedVehicleTypeId);
  const [selectedVehicleTypeCode, setSelectedVehicleTypeCode] = useState<string | undefined>(savedSession?.selectedVehicleTypeCode);
  const [selectedCategory, setSelectedCategory] = useState<ServiceCategory | undefined>(savedSession?.selectedCategory);
  const [selectedServiceCategoryId, setSelectedServiceCategoryId] = useState<number | undefined>(savedSession?.selectedServiceCategoryId);
  const [selectedServiceCategoryCode, setSelectedServiceCategoryCode] = useState<string | undefined>(savedSession?.selectedServiceCategoryCode);
  const [selectedPackage, setSelectedPackage] = useState<ServicePackage | undefined>(savedSession?.selectedPackage);
  const [selectedPackageId, setSelectedPackageId] = useState<number | undefined>(savedSession?.selectedPackageId);
  const [selectedPackageCode, setSelectedPackageCode] = useState<string | undefined>(savedSession?.selectedPackageCode);
  const [selectedAdditionalServices, setSelectedAdditionalServices] = useState<string | undefined>(undefined);
  const [selectedAdditionalAmount, setSelectedAdditionalAmount] = useState<number>(0);
  const [customerDetails, setCustomerDetails] = useState<CustomerDetails | undefined>(savedSession?.customerDetails);
  const [paymentMode, setPaymentMode] = useState<PaymentMode | undefined>(savedSession?.paymentMode);

  // SQL Server Order ID & Order Number
  const [activeOrderId, setActiveOrderId] = useState<number | undefined>(savedSession?.activeOrderId);
  const [activeOrderNo, setActiveOrderNo] = useState<string | undefined>(savedSession?.activeOrderNo);
  
  // Completed Order State & Bill Number Counter (e.g. RB000001)
  const [billCounter, setBillCounter] = useState<number>(savedSession?.billCounter || 1);
  const [completedOrder, setCompletedOrder] = useState<KioskOrder | null>(savedSession?.completedOrder || null);
  const [createdOrderData, setCreatedOrderData] = useState<CreatedOrderResponse | null>(null);

  // Staff POS Authentication Modal State
  const [isStaffLoginModalOpen, setIsStaffLoginModalOpen] = useState<boolean>(false);

  // Idle Promotional Slideshow State
  // Default to showing promotional idle slideshow if no ongoing order in progress
  const [isIdleActive, setIsIdleActive] = useState<boolean>(() => {
    return !savedSession?.selectedVehicle && !savedSession?.selectedDealer && !savedSession?.customerDetails;
  });

  // Inactivity Confirmation Modal State (Order In-Progress Timeout)
  const [showInactivityModal, setShowInactivityModal] = useState<boolean>(false);
  const [inactivityCountdown, setInactivityCountdown] = useState<number>(30);
  const [isPaymentProcessing, setIsPaymentProcessing] = useState<boolean>(false);

  const inactivityTimerRef = useRef<any>(null);
  const countdownTimerRef = useRef<any>(null);
  const handleResetSessionRef = useRef<() => void>(() => {});
  const isIdleActiveRef = useRef<boolean>(isIdleActive);
  isIdleActiveRef.current = isIdleActive;
  const showInactivityModalRef = useRef<boolean>(showInactivityModal);
  showInactivityModalRef.current = showInactivityModal;
  const currentPageRef = useRef<KioskPage>(currentPage);
  currentPageRef.current = currentPage;
  const isPaymentProcessingRef = useRef<boolean>(isPaymentProcessing);
  isPaymentProcessingRef.current = isPaymentProcessing;

  // Clear countdown timer utility
  const clearCountdownTimer = useCallback(() => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  }, []);

  // Universal Inactivity Timer Handler (1 Minute = 60,000ms)
  const resetInactivityTimer = useCallback(() => {
    // If confirmation modal is currently visible, let the countdown handle auto-cancel
    if (showInactivityModalRef.current) return;

    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }

    // If promotional slideshow is currently covering the screen, no background timer needed
    if (isIdleActiveRef.current) return;

    inactivityTimerRef.current = setTimeout(() => {
      // CASE 1: Kiosk Idle Screen (Customer Login / Welcome)
      if (currentPageRef.current === 'PAGE_1_USER_TYPE') {
        setIsIdleActive(true);
        return;
      }

      // CASE 2: Order Success Screen
      if (currentPageRef.current === 'PAGE_6_SUCCESS') {
        handleResetSessionRef.current();
        return;
      }

      // CASE 3: Customer is placing an order (Vehicles, Services, Details, Payment, Dealer)
      // Never interrupt active payment terminal / card processing
      if (isPaymentProcessingRef.current) {
        resetInactivityTimer();
        return;
      }

      // Pause ordering screen and display confirmation popup
      setShowInactivityModal(true);
    }, 60000);
  }, []);

  // Dedicated effect to run the countdown whenever the inactivity modal opens
  useEffect(() => {
    if (!showInactivityModal) {
      clearCountdownTimer();
      return;
    }

    setInactivityCountdown(30);
    clearCountdownTimer();

    countdownTimerRef.current = setInterval(() => {
      setInactivityCountdown((prev) => {
        if (prev <= 1) {
          clearCountdownTimer();
          setShowInactivityModal(false);
          handleResetSessionRef.current();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      clearCountdownTimer();
    };
  }, [showInactivityModal, clearCountdownTimer]);

  // Handle customer continuing their existing order from the inactivity popup
  const handleContinueOrderFromInactivity = () => {
    showInactivityModalRef.current = false;
    setShowInactivityModal(false);
    resetInactivityTimer();
  };

  // Handle customer cancelling their order from the inactivity popup
  const handleCancelOrderFromInactivity = () => {
    showInactivityModalRef.current = false;
    setShowInactivityModal(false);
    handleResetSessionRef.current();
  };

  // Any screen touch/interaction resets the inactivity timer
  const handleScreenTouchActivity = () => {
    if (!showInactivityModalRef.current) {
      resetInactivityTimer();
    }
  };

  const handleDismissIdle = () => {
    isIdleActiveRef.current = false;
    setIsIdleActive(false);
    resetInactivityTimer();
    if (currentPage !== 'PAGE_1_USER_TYPE') {
      navigateToPage('PAGE_1_USER_TYPE', '/customer-login');
    }
  };

  useEffect(() => {
    if (currentPage !== 'PAGE_5_PAYMENT' && isPaymentProcessing) {
      setIsPaymentProcessing(false);
    }
  }, [currentPage, isPaymentProcessing]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onWebActivity = () => {
      if (!showInactivityModalRef.current && !isIdleActiveRef.current) {
        resetInactivityTimer();
      }
    };
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((evt) => window.addEventListener(evt, onWebActivity, { passive: true }));
    return () => {
      events.forEach((evt) => window.removeEventListener(evt, onWebActivity));
    };
  }, [resetInactivityTimer]);

  useEffect(() => {
    if (!isIdleActive) {
      resetInactivityTimer();
    } else if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
    return () => {
      if (inactivityTimerRef.current) clearTimeout(inactivityTimerRef.current);
    };
  }, [isIdleActive, currentPage, resetInactivityTimer]);

  const handleOpenStaffLogin = () => {
    setIsStaffLoginModalOpen(true);
  };

  const handleStaffLoginSuccess = (user: AuthenticatedUser) => {
    setIsStaffLoginModalOpen(false);
    const targetRoute = getRouteForUserGroup(user);
    if (onNavigateScreen) {
      onNavigateScreen(targetRoute);
    } else if (onExitToPos) {
      onExitToPos();
    }
  };

  // Proactive background prefetching for all kiosk steps
  useEffect(() => {
    let isMounted = true;
    const prefetchKioskData = async () => {
      try {
        const [vehicles, categories] = await Promise.all([
          fetchVehicleTypes().catch(() => []),
          fetchServiceCategories().catch(() => []),
          fetchAllDealers(false).catch(() => []),
          fetchCompanySettings().catch(() => ({} as any)),
        ]);

        if (!isMounted) return;

        // Prefetch packages for each category
        if (Array.isArray(categories)) {
          for (const cat of categories) {
            if (cat.serviceCategoryId) {
              fetchPackagesByCategory(cat.serviceCategoryId).catch(() => []);
            }
          }
        }
      } catch (e) {
        // Silent background prefetch fallback
      }
    };

    prefetchKioskData();
    return () => {
      isMounted = false;
    };
  }, []);

  // Sync state changes with session storage for browser refresh restoration
  useEffect(() => {
    saveKioskSession({
      userType,
      selectedDealer,
      isDealerAuthenticated,
      selectedVehicle,
      selectedVehicleTypeId,
      selectedVehicleTypeCode,
      selectedCategory,
      selectedServiceCategoryId,
      selectedServiceCategoryCode,
      selectedPackage,
      selectedPackageId,
      selectedPackageCode,
      customerDetails,
      paymentMode,
      activeOrderId,
      activeOrderNo,
      billCounter,
      completedOrder,
    });
  }, [
    userType,
    selectedDealer,
    isDealerAuthenticated,
    selectedVehicle,
    selectedVehicleTypeId,
    selectedVehicleTypeCode,
    selectedCategory,
    selectedServiceCategoryId,
    selectedServiceCategoryCode,
    selectedPackage,
    selectedPackageId,
    selectedPackageCode,
    customerDetails,
    paymentMode,
    activeOrderId,
    activeOrderNo,
    billCounter,
    completedOrder,
  ]);

  // Synchronize route changes from external navigation / refresh / back-forward
  useEffect(() => {
    if (initialPage && initialPage !== currentPage) {
      setCurrentPage(initialPage);
    }
  }, [initialPage]);

  useEffect(() => {
    if (initialUserType && initialUserType !== userType) {
      if (userType === 'DEALER' && initialUserType === 'CUSTOMER' && !['/customer-login', '/kiosk'].includes(currentRoute || '')) {
        return;
      }
      setUserType(initialUserType);
    }
  }, [initialUserType, currentRoute, userType]);

  const navigateToPage = (page: KioskPage, route: string) => {
    setCurrentPage(page);
    onNavigateScreen?.(route);
  };

  // Safe fallback if direct URL access lacks required prerequisites
  useEffect(() => {
    if (currentPage === 'PAGE_5_PAYMENT' && (!selectedVehicle || !selectedCategory || !selectedPackage || !customerDetails)) {
      navigateToPage('PAGE_2_VEHICLE', '/new-wash');
    } else if (currentPage === 'PAGE_4_DETAILS' && (!selectedVehicle || !selectedCategory || !selectedPackage)) {
      navigateToPage('PAGE_2_VEHICLE', '/new-wash');
    } else if ((currentPage === 'PAGE_3_SERVICE_CAT' || currentPage === 'PAGE_3_PACKAGES') && !selectedVehicle) {
      navigateToPage('PAGE_2_VEHICLE', '/new-wash');
    } else if (currentPage === 'DEALER_PASSWORD' && !selectedDealer) {
      navigateToPage('DEALER_CHOOSE', '/dealer-login');
    } else if (currentPage === 'DEALER_CREDIT_CONFIRM' && (!selectedDealer || !selectedVehicle || !selectedCategory || !selectedPackage || !customerDetails)) {
      navigateToPage('PAGE_2_VEHICLE', '/new-wash');
    } else if (currentPage === 'PAGE_6_SUCCESS' && !completedOrder) {
      navigateToPage('PAGE_1_USER_TYPE', '/customer-login');
    }
  }, [
    currentPage,
    selectedVehicle,
    selectedCategory,
    selectedPackage,
    customerDetails,
    selectedDealer,
    completedOrder,
  ]);

  // ================= 1. PAGE 1: USER TYPE =================
  const handleSelectCustomer = () => {
    setUserType('CUSTOMER');
    setSelectedDealer(undefined);
    setIsDealerAuthenticated(false);
    navigateToPage('PAGE_2_VEHICLE', '/new-wash');
  };

  const handleSelectDealer = () => {
    setUserType('DEALER');
    navigateToPage('DEALER_CHOOSE', '/dealer-login');
  };

  // ================= 2. DEALER FLOW: CHOOSE DEALER =================
  const handleDealerChosen = (dealer: DealerOption) => {
    setSelectedDealer(dealer);
    setIsDealerAuthenticated(false);
    navigateToPage('DEALER_PASSWORD', '/dealer-password');
  };

  // ================= 3. DEALER FLOW: PASSWORD VERIFICATION =================
  const handleDealerPasswordSuccess = () => {
    setIsDealerAuthenticated(true);
    navigateToPage('PAGE_2_VEHICLE', '/new-wash');
  };

  // ================= 4. COMMON: VEHICLE SELECTION =================
  const handleContinueVehicle = (
    vehicle: VehicleOption, 
    vehicleTypeId?: number,
    vehicleDetails?: { vehicleNumber: string; remarks?: string }
  ) => {
    setSelectedVehicle(vehicle);
    setSelectedVehicleTypeId(vehicleTypeId || vehicle.vehicleTypeId);
    setSelectedVehicleTypeCode(vehicle.vehicleTypeCode);
    if (vehicleDetails) {
      setCustomerDetails({
        vehicleNumber: vehicleDetails.vehicleNumber,
        customerName: selectedDealer?.name || 'Authorized Dealer',
        mobileNumber: selectedDealer?.phone || '-',
      });
    }
    navigateToPage('PAGE_3_SERVICE_CAT', '/services');
  };

  const handleBackFromVehicle = () => {
    if (userType === 'DEALER') {
      navigateToPage('DEALER_PASSWORD', '/dealer-password');
    } else {
      navigateToPage('PAGE_1_USER_TYPE', '/customer-login');
    }
  };

  // ================= 5. COMMON: SERVICE & PACKAGE SELECTION =================
  const handleContinueServices = async (
    category: ServiceCategory,
    pkg: ServicePackage,
    serviceCategoryId?: number,
    additionalServices?: string,
    additionalAmount?: number
  ) => {
    setSelectedCategory(category);
    setSelectedServiceCategoryId(serviceCategoryId || category.serviceCategoryId);
    setSelectedServiceCategoryCode(category.serviceCategoryCode);
    setSelectedPackage(pkg);
    setSelectedPackageId(pkg.packageId);
    setSelectedPackageCode(pkg.packageCode);
    setSelectedAdditionalServices(additionalServices);
    setSelectedAdditionalAmount(additionalAmount || 0);
    setCreatedOrderData(null);
    setActiveOrderId(undefined);
    setActiveOrderNo(undefined);

    // Both Customer and Dealer navigate to Details screen (all fields optional for dealer)
    navigateToPage('PAGE_4_DETAILS', '/details');
  };

  // ================= 6. COMMON: DETAILS FORM (DEFER DB SAVE UNTIL PAYMENT) =================
  const handleContinueDetails = async (details: CustomerDetails) => {
    setCustomerDetails(details);
    navigateToPage('PAGE_5_PAYMENT', '/checkout');
  };

  // ================= 7. COMMON PAYMENT HANDLER (CASH / CARD / PAYNOW / CREDIT) =================
  const handleConfirmPayment = async (mode: PaymentMode) => {
    setPaymentMode(mode);

    if (!selectedVehicle || !selectedCategory || !selectedPackage || !customerDetails) {
      return;
    }

    let currentOrderId = activeOrderId;
    let currentOrderNo = activeOrderNo;
    let currentOrderData = createdOrderData;

    if (!currentOrderId) {
      try {
        const vTypeId = selectedVehicleTypeId || selectedVehicle?.vehicleTypeId || 1;
        const catId = selectedServiceCategoryId || selectedCategory?.serviceCategoryId || 1;
        const pkgId = selectedPackageId || selectedPackage?.packageId || 1;
        const isDealerFlow = userType === 'DEALER' || Boolean(selectedDealer);
        const dId = (isDealerFlow && selectedDealer?.id)
          ? parseInt(String(selectedDealer.id), 10)
          : undefined;
        const vNum = customerDetails.vehicleNumber ? customerDetails.vehicleNumber.trim().toUpperCase() : '';
        const cName = isDealerFlow && selectedDealer ? selectedDealer.name : (customerDetails.customerName?.trim() || 'Walk-in');
        const mNum = isDealerFlow && selectedDealer?.phone ? selectedDealer.phone : (customerDetails.mobileNumber?.trim() || '-');

        const saved = await createCarWashOrder({
          customerName: cName,
          vehicleNumber: vNum,
          mobileNumber: mNum,
          vehicleTypeId: vTypeId,
          serviceCategoryId: catId,
          packageId: pkgId,
          dealerId: dId,
          additionalServices: selectedAdditionalServices,
          additionalAmount: selectedAdditionalAmount,
          promoCode: customerDetails.promoCode || undefined,
        });

        currentOrderId = saved.orderId;
        currentOrderNo = saved.orderNo;
        currentOrderData = saved;
        setActiveOrderId(saved.orderId);
        setActiveOrderNo(saved.orderNo);
        setCreatedOrderData(saved);
      } catch (err: any) {
        console.error('[handleConfirmPayment createOrder Error]', err);
        Alert.alert(
          'Booking Error',
          err?.message || 'Failed to save booking into database. Please try again.'
        );
        return;
      }
    }

    const orderNo = currentOrderNo || `RB${String(billCounter).padStart(6, '0')}`;
    const isDealerOrder = userType === 'DEALER' || Boolean(selectedDealer);
    const pkgAmount = createdOrderData?.packagePrice != null 
      ? Number(createdOrderData.packagePrice) 
      : (isDealerOrder && selectedPackage.dealerPrice != null ? selectedPackage.dealerPrice : selectedPackage.price);
    const extraAmt = Number(selectedAdditionalAmount || 0);
    const baseAmount = Number((pkgAmount + extraAmt).toFixed(2));
    const gstPercent = currentOrderData?.gstPercent != null ? Number(currentOrderData.gstPercent) : getCachedGstRate();
    const computedGst = Number((baseAmount * (gstPercent / 100)).toFixed(2));
    const gstAmount = currentOrderData?.gstAmount != null
      ? Number(currentOrderData.gstAmount)
      : computedGst;
    const rawDiscountAmt = currentOrderData?.discountAmount != null
      ? Number(currentOrderData.discountAmount)
      : Number(customerDetails.promoDiscountAmount || 0);
    const totalAmount = currentOrderData?.totalAmount != null
      ? Math.max(0, Number(currentOrderData.totalAmount))
      : Math.max(0, Number((baseAmount + gstAmount - rawDiscountAmt).toFixed(2)));

    const isCredit = String(mode).toUpperCase() === 'CREDIT';
    const isCash = String(mode).toUpperCase() === 'CASH';

    // Update payment mode in SQL Server dbo.CarWashOrder first, then broadcast to POS
    if (currentOrderId) {
      try {
        await updateOrderPayment(currentOrderId, {
          payMode: String(mode),
          confirmPaid: !isCash && !isCredit,
          changedBy: isDealerOrder ? `DEALER:${selectedDealer?.code || selectedDealer?.name || 'DEALER'}` : 'KIOSK',
          remarks: isCredit
            ? `Dealer credit authorized for ${selectedDealer?.name || customerDetails.customerName} - Bill: ${orderNo}`
            : !isCash
              ? `Payment completed via ${mode} at Kiosk`
              : 'Cash payment selected at Kiosk - pay at counter',
        });
      } catch (err: any) {
        console.warn('Payment update warning:', err?.message);
      }
    }

    // Broadcast order alert to POS immediately after DB update completes
    broadcastNewKioskOrder({
      orderId: currentOrderId,
      orderNo: orderNo,
      customerName: customerDetails.customerName,
      vehiclePlate: customerDetails.vehicleNumber,
      vehicleType: selectedVehicle.name,
      packageName: selectedPackage.name,
      amount: totalAmount,
      payMode: String(mode),
      payStatus: isCash ? 'PENDING' : (isCredit ? 'PENDING' : 'PAID'),
      isDealer: isDealerOrder,
      dealerName: selectedDealer?.name || (isDealerOrder ? customerDetails.customerName : undefined),
      timestamp: new Date().toISOString(),
    });

    const newOrder: KioskOrder = {
      orderId: activeOrderId,
      orderNo: orderNo,
      billNumber: orderNo,
      userType: isDealerOrder ? 'DEALER' : 'CUSTOMER',
      selectedDealer: selectedDealer,
      vehicle: selectedVehicle,
      serviceCategory: selectedCategory,
      selectedPackage: selectedPackage,
      customerDetails: customerDetails,
      paymentMode: mode,
      paymentStatus: isCash ? 'PENDING' : (isCredit ? 'PENDING' : 'PAID'),
      packagePrice: pkgAmount,
      dealerPrice: selectedPackage.dealerPrice || pkgAmount,
      gstPercent,
      totalAmount,
      originalAmount: currentOrderData?.originalAmount ?? customerDetails.originalAmount ?? totalAmount,
      discountAmount: currentOrderData?.discountAmount ?? customerDetails.promoDiscountAmount ?? 0,
      appliedPromoCode: currentOrderData?.appliedPromoCode ?? customerDetails.promoCode,
      discountType: currentOrderData?.discountType ?? customerDetails.promoDiscountType,
      discountValue: currentOrderData?.discountValue ?? customerDetails.promoDiscountValue,
      gstAmount,
      additionalServices: selectedAdditionalServices,
      additionalAmount: extraAmt,
      outstandingAmount: isCredit ? totalAmount : 0,
      createdAt: new Date().toLocaleTimeString('en-SG', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    };

    setCompletedOrder(newOrder);
    setBillCounter((prev) => prev + 1);
    navigateToPage('PAGE_6_SUCCESS', '/success');
  };

  // ================= 8. DEALER FLOW: AUTOMATIC CREDIT ORDER PLACEMENT =================
  const handlePlaceDealerCreditOrder = async () => {
    await handleConfirmPayment('CREDIT');
  };

  // ================= RESET STATE: NEW CUSTOMER OR DEALER =================
  const handleResetSession = () => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
    clearCountdownTimer();
    setShowInactivityModal(false);
    clearKioskSession();
    setUserType('CUSTOMER');
    setSelectedDealer(undefined);
    setIsDealerAuthenticated(false);
    setSelectedVehicle(undefined);
    setSelectedVehicleTypeId(undefined);
    setSelectedVehicleTypeCode(undefined);
    setSelectedCategory(undefined);
    setSelectedServiceCategoryId(undefined);
    setSelectedServiceCategoryCode(undefined);
    setSelectedPackage(undefined);
    setSelectedPackageId(undefined);
    setSelectedPackageCode(undefined);
    setSelectedAdditionalServices(undefined);
    setSelectedAdditionalAmount(0);
    setCustomerDetails(undefined);
    setPaymentMode(undefined);
    setActiveOrderId(undefined);
    setActiveOrderNo(undefined);
    setCompletedOrder(null);
    navigateToPage('PAGE_1_USER_TYPE', '/customer-login');
    setIsIdleActive(false);
  };
  handleResetSessionRef.current = handleResetSession;

  return (
    <View
      style={styles.container}
      onStartShouldSetResponderCapture={() => {
        handleScreenTouchActivity();
        return false;
      }}
      onMoveShouldSetResponderCapture={() => {
        handleScreenTouchActivity();
        return false;
      }}
      onTouchStart={handleScreenTouchActivity}
    >
      {/* Full-screen Idle Promotional Slideshow */}
      {isIdleActive && (
        <KioskPromotionSlideshow
          onTouchAnywhere={handleDismissIdle}
          onNoPromotions={() => setIsIdleActive(false)}
        />
      )}

      <View style={styles.portraitWrapper}>
        {/* PAGE 1: Customer vs Dealer */}
        {currentPage === 'PAGE_1_USER_TYPE' && (
          <Page1UserTypeScreen
            onSelectCustomer={handleSelectCustomer}
            onSelectDealer={handleSelectDealer}
            onExitToPos={handleOpenStaffLogin}
          />
        )}

        {/* DEALER FLOW: Page 2 - Choose Dealer */}
        {currentPage === 'DEALER_CHOOSE' && (
          <DealerChooseScreen
            initialDealer={selectedDealer}
            onContinue={handleDealerChosen}
            onBack={() => navigateToPage('PAGE_1_USER_TYPE', '/customer-login')}
            onExitToPos={handleOpenStaffLogin}
          />
        )}

        {/* DEALER FLOW: Page 3 - Dealer Password */}
        {currentPage === 'DEALER_PASSWORD' && selectedDealer && (
          <DealerPasswordScreen
            dealer={selectedDealer}
            onSuccess={handleDealerPasswordSuccess}
            onBack={() => navigateToPage('DEALER_CHOOSE', '/dealer-login')}
            onExitToPos={handleOpenStaffLogin}
          />
        )}

        {/* PAGE 4 (Dealer) / PAGE 2 (Customer): Vehicle Selection */}
        {currentPage === 'PAGE_2_VEHICLE' && (
          <Page2VehicleScreen
            initialVehicle={selectedVehicle}
            isDealer={userType === 'DEALER'}
            dealer={selectedDealer}
            initialVehicleNumber={customerDetails?.vehicleNumber}
            onContinue={handleContinueVehicle}
            onBack={handleBackFromVehicle}
            onExitToPos={handleOpenStaffLogin}
          />
        )}

        {/* PAGE 5 (Dealer) / PAGE 3 (Customer): Service & Package Selection */}
        {(currentPage === 'PAGE_3_SERVICE_CAT' || currentPage === 'PAGE_3_PACKAGES') && (
          <Page3ServiceScreen
            initialStep={currentPage === 'PAGE_3_PACKAGES' ? 'PACKAGES' : 'CATEGORIES'}
            initialCategory={selectedCategory}
            initialPackage={selectedPackage}
            initialAdditionalServices={selectedAdditionalServices}
            isDealer={userType === 'DEALER'}
            dealer={selectedDealer}
            vehicleNumber={customerDetails?.vehicleNumber}
            vehicle={selectedVehicle}
            onContinue={handleContinueServices}
            onBack={() => navigateToPage('PAGE_2_VEHICLE', '/new-wash')}
            onExitToPos={handleOpenStaffLogin}
          />
        )}

        {/* PAGE 6 (Dealer) / PAGE 4 (Customer): Customer Details Form */}
        {currentPage === 'PAGE_4_DETAILS' && (
          <Page4DetailsScreen
            initialDetails={customerDetails}
            isDealer={userType === 'DEALER'}
            dealer={selectedDealer}
            selectedVehicle={selectedVehicle}
            selectedPackage={selectedPackage}
            additionalServices={selectedAdditionalServices}
            additionalAmount={selectedAdditionalAmount}
            onContinue={handleContinueDetails}
            onBack={() => navigateToPage('PAGE_3_PACKAGES', '/packages')}
            onExitToPos={handleOpenStaffLogin}
          />
        )}

        {/* Page 5: Payment Mode Selection (Both Customer & Dealer) */}
        {currentPage === 'PAGE_5_PAYMENT' && selectedVehicle && selectedCategory && selectedPackage && customerDetails && (
          <Page5PaymentScreen
            vehicle={selectedVehicle}
            category={selectedCategory}
            selectedPackage={selectedPackage}
            customerDetails={customerDetails}
            isDealer={userType === 'DEALER'}
            dealer={selectedDealer}
            initialPaymentMode={paymentMode}
            additionalAmount={selectedAdditionalAmount}
            orderNo={activeOrderNo}
            savedOrder={createdOrderData}
            onConfirmPayment={handleConfirmPayment}
            onBack={() => navigateToPage('PAGE_4_DETAILS', '/details')}
            onExitToPos={handleOpenStaffLogin}
            onPaymentProcessingChange={setIsPaymentProcessing}
          />
        )}

        {/* DEALER FLOW: Final Step - Automatic Credit Payment Confirmation */}
        {currentPage === 'DEALER_CREDIT_CONFIRM' && selectedDealer && selectedVehicle && selectedCategory && selectedPackage && customerDetails && (
          <DealerCreditConfirmScreen
            dealer={selectedDealer}
            vehicle={selectedVehicle}
            category={selectedCategory}
            selectedPackage={selectedPackage}
            customerDetails={customerDetails}
            onPlaceOrder={handlePlaceDealerCreditOrder}
            onBack={() => navigateToPage('PAGE_4_DETAILS', '/details')}
            onExitToPos={handleOpenStaffLogin}
          />
        )}

        {/* FINAL: Success Screen & Bill Number (Both Customer & Dealer) */}
        {currentPage === 'PAGE_6_SUCCESS' && completedOrder && (
          <Page6SuccessScreen
            order={completedOrder}
            onNewCustomer={handleResetSession}
            onExitToPos={handleOpenStaffLogin}
          />
        )}
      </View>

      {/* Inactivity Order Continuation Confirmation Modal */}
      <InactivityPromptModal
        visible={showInactivityModal}
        countdownSeconds={inactivityCountdown}
        onContinueOrder={handleContinueOrderFromInactivity}
        onCancelOrder={handleCancelOrderFromInactivity}
      />

      {/* Staff POS Authorization Modal */}
      <StaffPosLoginModal
        visible={isStaffLoginModalOpen}
        onClose={() => setIsStaffLoginModalOpen(false)}
        onSuccess={handleStaffLoginSuccess}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    width: '100%',
    height: '100%',
    margin: 0,
    padding: 0,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? {
          width: '100vw' as any,
          height: '100vh' as any,
          maxWidth: '100vw' as any,
          maxHeight: '100vh' as any,
          boxSizing: 'border-box' as any,
        }
      : {}),
  },
  portraitWrapper: {
    flex: 1,
    width: '100%',
    height: '100%',
    margin: 0,
    padding: 0,
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
    ...(Platform.OS === 'web'
      ? {
          width: '100%' as any,
          height: '100%' as any,
          maxWidth: '100%' as any,
          maxHeight: '100%' as any,
          boxSizing: 'border-box' as any,
        }
      : {}),
  },
});
