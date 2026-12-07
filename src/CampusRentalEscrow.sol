// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract CampusRentalEscrow {
    enum ListingStatus {
        Available,
        Unavailable
    }

    enum BookingStatus {
        Booked,
        InUse,
        ReturnReported,
        Disputed,
        Resolved,
        Cancelled,
        Expired
    }

    struct User {
        string name;
        string ipfsAvatarCID;
        bool isRegistered;
    }

    struct Listing {
        uint256 listingId;
        address owner;
        uint256 rentalFee;
        uint256 deposit;
        string ipfsDetailsCID;
        ListingStatus status;
    }

    struct Booking {
        uint256 bookingId;
        uint256 listingId;
        address owner;
        address borrower;
        uint256 rentalFee;
        uint256 deposit;
        uint256 pickupDeadline;
        uint256 returnDeadline;
        string ipfsReturnCID;
        string ipfsEvidenceCID;
        bool returnReported;
        BookingStatus status;
    }

    event UserRegistered(address indexed user, string name, string ipfsAvatarCID);
    event EquipmentListed(
        uint256 indexed listingId, address indexed owner, uint256 rentalFee, uint256 deposit, string ipfsDetailsCID
    );
    event BookingCreated(
        uint256 indexed bookingId,
        uint256 indexed listingId,
        address indexed borrower,
        uint256 pickupDeadline,
        uint256 returnDeadline
    );
    event PickupConfirmed(uint256 indexed bookingId, address indexed borrower);
    event BookingCancelled(uint256 indexed bookingId, address indexed borrower);
    event BookingExpired(uint256 indexed bookingId, address indexed triggeredBy);
    event ReturnReported(uint256 indexed bookingId, address indexed borrower, string ipfsReturnCID);
    event ReturnApproved(uint256 indexed bookingId, address indexed owner, uint256 platformFee);
    event DisputeOpened(uint256 indexed bookingId, address indexed openedBy, bool isNonReturn, string ipfsEvidenceCID);
    event DisputeResolved(uint256 indexed bookingId, uint256 ownerDepositAward, uint256 platformFee);
    event FundsClaimed(address indexed recipient, uint256 amount);

    error OnlyCoordinator();
    error CoordinatorCannotParticipate();
    error AlreadyRegistered();
    error NotRegistered();
    error InvalidInput();
    error ListingNotFound();
    error ListingNotAvailable();
    error CannotBookOwnListing();
    error InvalidDeadlines();
    error IncorrectPaymentAmount();
    error BookingNotFound();
    error UnauthorizedCaller();
    error InvalidBookingState();
    error DeadlinePassed();
    error DeadlineNotReached();
    error InvalidDepositAward();
    error NoFundsToClaim();
    error TransferFailed();

    address public immutable coordinator;
    uint256 public listingCount;
    uint256 public bookingCount;
    mapping(address => User) public users;
    mapping(uint256 => Listing) public listings;
    mapping(uint256 => Booking) public bookings;
    mapping(address => uint256) public withdrawableBalances;

    constructor() {
        coordinator = msg.sender;
    }

    modifier registeredParticipant() {
        if (msg.sender == coordinator) revert CoordinatorCannotParticipate();
        if (!users[msg.sender].isRegistered) revert NotRegistered();
        _;
    }

    function registerUser(string calldata name, string calldata ipfsAvatarCID) external {
        if (msg.sender == coordinator) revert CoordinatorCannotParticipate();
        if (users[msg.sender].isRegistered) revert AlreadyRegistered();
        if (bytes(name).length == 0 || bytes(ipfsAvatarCID).length == 0) revert InvalidInput();

        users[msg.sender] = User(name, ipfsAvatarCID, true);
        emit UserRegistered(msg.sender, name, ipfsAvatarCID);
    }

    function listEquipment(uint256 rentalFee, uint256 deposit, string calldata ipfsDetailsCID)
        external
        registeredParticipant
    {
        if (rentalFee == 0 || deposit == 0 || bytes(ipfsDetailsCID).length == 0) revert InvalidInput();
        if (deposit > type(uint256).max - rentalFee) revert InvalidInput();

        uint256 listingId = ++listingCount;
        Listing storage listing = listings[listingId]; // A new listing starts Available.
        listing.listingId = listingId;
        listing.owner = msg.sender;
        listing.rentalFee = rentalFee;
        listing.deposit = deposit;
        listing.ipfsDetailsCID = ipfsDetailsCID;
        emit EquipmentListed(listingId, msg.sender, rentalFee, deposit, ipfsDetailsCID);
    }

    function bookEquipment(uint256 listingId, uint256 pickupDeadline, uint256 returnDeadline)
        external
        payable
        registeredParticipant
    {
        Listing storage listing = listings[listingId];
        if (listing.listingId == 0) revert ListingNotFound();
        if (listing.status != ListingStatus.Available) revert ListingNotAvailable();
        if (listing.owner == msg.sender) revert CannotBookOwnListing();
        if (pickupDeadline <= block.timestamp || returnDeadline <= pickupDeadline) revert InvalidDeadlines();
        uint256 rentalFee = listing.rentalFee;
        uint256 deposit = listing.deposit;
        if (msg.value != rentalFee + deposit) revert IncorrectPaymentAmount();

        uint256 bookingId = ++bookingCount;
        // IDs are never reused. The fresh record starts Booked, with no return or evidence.
        Booking storage booking = bookings[bookingId];
        booking.bookingId = bookingId;
        booking.listingId = listingId;
        booking.owner = listing.owner;
        booking.borrower = msg.sender;
        booking.rentalFee = rentalFee;
        booking.deposit = deposit;
        booking.pickupDeadline = pickupDeadline;
        booking.returnDeadline = returnDeadline;
        listing.status = ListingStatus.Unavailable;
        emit BookingCreated(bookingId, listingId, msg.sender, pickupDeadline, returnDeadline);
    }

    function confirmPickup(uint256 bookingId) external {
        Booking storage booking = _booking(bookingId, BookingStatus.Booked);
        if (msg.sender != booking.borrower) revert UnauthorizedCaller();
        if (block.timestamp >= booking.pickupDeadline) revert DeadlinePassed();

        booking.status = BookingStatus.InUse;
        emit PickupConfirmed(bookingId, msg.sender);
    }

    function cancelBooking(uint256 bookingId) external {
        Booking storage booking = _booking(bookingId, BookingStatus.Booked);
        if (msg.sender != booking.borrower) revert UnauthorizedCaller();
        if (block.timestamp >= booking.pickupDeadline) revert DeadlinePassed();

        _refund(booking, BookingStatus.Cancelled);
        emit BookingCancelled(bookingId, msg.sender);
    }

    function expireBooking(uint256 bookingId) external {
        Booking storage booking = _booking(bookingId, BookingStatus.Booked);
        if (msg.sender != booking.owner && msg.sender != booking.borrower) revert UnauthorizedCaller();
        if (block.timestamp < booking.pickupDeadline) revert DeadlineNotReached();

        _refund(booking, BookingStatus.Expired);
        emit BookingExpired(bookingId, msg.sender);
    }

    function reportReturn(uint256 bookingId, string calldata ipfsReturnCID) external {
        Booking storage booking = _booking(bookingId, BookingStatus.InUse);
        if (msg.sender != booking.borrower) revert UnauthorizedCaller();
        if (bytes(ipfsReturnCID).length == 0) revert InvalidInput();

        booking.ipfsReturnCID = ipfsReturnCID;
        booking.returnReported = true;
        booking.status = BookingStatus.ReturnReported;
        emit ReturnReported(bookingId, msg.sender, ipfsReturnCID);
    }

    function approveReturn(uint256 bookingId) external {
        Booking storage booking = _booking(bookingId, BookingStatus.ReturnReported);
        if (msg.sender != booking.owner) revert UnauthorizedCaller();

        uint256 platformFee = _settle(booking, 0);
        emit ReturnApproved(bookingId, msg.sender, platformFee);
    }

    function openDispute(uint256 bookingId, string calldata ipfsEvidenceCID) external {
        Booking storage booking = bookings[bookingId];
        if (booking.bookingId == 0) revert BookingNotFound();
        bool isNonReturn = booking.status == BookingStatus.InUse;
        if (isNonReturn) {
            if (msg.sender != booking.owner) revert UnauthorizedCaller();
            if (block.timestamp <= booking.returnDeadline) revert DeadlineNotReached();
        } else {
            if (booking.status != BookingStatus.ReturnReported) revert InvalidBookingState();
            if (msg.sender != booking.owner && msg.sender != booking.borrower) revert UnauthorizedCaller();
        }
        if (bytes(ipfsEvidenceCID).length == 0) revert InvalidInput();

        booking.ipfsEvidenceCID = ipfsEvidenceCID;
        booking.status = BookingStatus.Disputed;
        emit DisputeOpened(bookingId, msg.sender, isNonReturn, ipfsEvidenceCID);
    }

    function resolveDispute(uint256 bookingId, uint256 ownerDepositAward) external {
        if (msg.sender != coordinator) revert OnlyCoordinator();
        Booking storage booking = _booking(bookingId, BookingStatus.Disputed);
        if (ownerDepositAward > booking.deposit || (!booking.returnReported && ownerDepositAward != booking.deposit)) {
            revert InvalidDepositAward();
        }

        uint256 platformFee = _settle(booking, ownerDepositAward);
        emit DisputeResolved(bookingId, ownerDepositAward, platformFee);
    }

    function claimFunds() external {
        uint256 amount = withdrawableBalances[msg.sender];
        if (amount == 0) revert NoFundsToClaim();

        withdrawableBalances[msg.sender] = 0;
        (bool sent,) = payable(msg.sender).call{value: amount}("");
        if (!sent) revert TransferFailed();
        emit FundsClaimed(msg.sender, amount);
    }

    function _booking(uint256 bookingId, BookingStatus expected) private view returns (Booking storage booking) {
        booking = bookings[bookingId];
        if (booking.bookingId == 0) revert BookingNotFound();
        if (booking.status != expected) revert InvalidBookingState();
    }

    function _refund(Booking storage booking, BookingStatus status) private {
        booking.status = status;
        listings[booking.listingId].status = ListingStatus.Available;
        withdrawableBalances[booking.borrower] += booking.rentalFee + booking.deposit;
    }

    function _settle(Booking storage booking, uint256 ownerDepositAward) private returns (uint256 platformFee) {
        platformFee = booking.rentalFee / 50; // 2%, rounded down to a whole Wei.
        booking.status = BookingStatus.Resolved;
        if (booking.returnReported) listings[booking.listingId].status = ListingStatus.Available;
        withdrawableBalances[coordinator] += platformFee;
        withdrawableBalances[booking.owner] += booking.rentalFee - platformFee + ownerDepositAward;
        withdrawableBalances[booking.borrower] += booking.deposit - ownerDepositAward;
    }
}
