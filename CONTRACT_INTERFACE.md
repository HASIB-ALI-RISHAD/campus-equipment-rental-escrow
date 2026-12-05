# Proposed Locked Contract Interface (`CampusRentalEscrow.sol`)

> **Purpose:** Member 1 should finalize/lock this contract interface (`pragma solidity ^0.8.20;`) first so **Member 2 (Frontend & IPFS)** and **Member 3 (Web3 & Event Integrator)** can develop in parallel without breaking changes.
> All monetary values on-chain are denominated in **Wei** (`1 ETH = 10^18 Wei`).

---

## 1. Roles & Isolation Rules

- **`coordinator` (`address public immutable coordinator`)**: Contract deployer (`msg.sender` in `constructor()`). Resolves disputes and earns the 2% protocol fee.
- **Registered Users (`Owner` / `Borrower`)**: Any non-coordinator wallet that calls `registerUser()`. Each address can register **only once** and may act as either Owner or Borrower across different bookings.
- **Role Isolation**: `coordinator` **cannot** register as a normal user or act as an Owner or Borrower in any listing or booking. An Owner **cannot** book their own listing.

---

## 2. Enums

```solidity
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
```

---

## 3. Structs

```solidity
struct User {
    string name;
    string ipfsAvatarCID;
    bool isRegistered;
}

struct Listing {
    uint256 listingId;
    address owner;
    uint256 rentalFee;       // in Wei (> 0)
    uint256 deposit;         // in Wei (> 0)
    string ipfsDetailsCID;   // Pinata JSON CID (title/description + condition photo CID)
    ListingStatus status;
}

struct Booking {
    uint256 bookingId;
    uint256 listingId;
    address owner;
    address borrower;
    uint256 rentalFee;       // locked snapshot in Wei
    uint256 deposit;         // locked snapshot in Wei
    uint256 pickupDeadline;  // Unix timestamp
    uint256 returnDeadline;  // Unix timestamp
    string ipfsReturnCID;    // Pinata CID of return proof
    string ipfsEvidenceCID;  // Pinata CID of dispute evidence
    bool returnReported;
    BookingStatus status;
}
```

---

## 4. Write Functions (State-Changing — Require `Signer`)

1. **`registerUser(string calldata _name, string calldata _ipfsAvatarCID)`**
   - Non-coordinator only; cannot register twice; non-empty name & CID.
2. **`listEquipment(uint256 _rentalFee, uint256 _deposit, string calldata _ipfsDetailsCID)`**
   - Registered non-coordinator user; `_rentalFee > 0`, `_deposit > 0`; assigns unique `listingId` and sets `ListingStatus.Available`.
3. **`bookEquipment(uint256 _listingId, uint256 _pickupDeadline, uint256 _returnDeadline) payable`**
   - Registered non-coordinator Borrower; listing must be `Available`; `msg.sender != listing.owner`.
   - Deadline check: `_pickupDeadline > block.timestamp` and `_returnDeadline > _pickupDeadline`.
   - Strict payment check: `msg.value == listing.rentalFee + listing.deposit` (reverts if strictly less or greater).
   - Creates `Booking` with `BookingStatus.Booked` and transitions listing to `ListingStatus.Unavailable`.
4. **`confirmPickup(uint256 _bookingId)`**
   - Borrower only; status must be `Booked` and `block.timestamp < pickupDeadline`; transitions booking to `InUse`.
5. **`cancelBooking(uint256 _bookingId)`**
   - Borrower only; status must be `Booked` and `block.timestamp < pickupDeadline`.
   - Credits `rentalFee + deposit` to Borrower's `withdrawableBalances`, sets booking to `Cancelled`, resets listing to `Available`.
6. **`expireBooking(uint256 _bookingId)`**
   - Either `owner` or `borrower`; status must be `Booked` and `block.timestamp >= pickupDeadline`.
   - Credits `rentalFee + deposit` to Borrower's `withdrawableBalances`, sets booking to `Expired`, resets listing to `Available`.
7. **`reportReturn(uint256 _bookingId, string calldata _ipfsReturnCID)`**
   - Borrower only; status must be `InUse` (allowed even if late, as long as no dispute was opened).
   - Stores `_ipfsReturnCID`, sets `returnReported = true`, transitions booking to `ReturnReported`.
8. **`approveReturn(uint256 _bookingId)`**
   - Owner only; status must be `ReturnReported`.
   - Computes 2% protocol fee on `rentalFee`:
     - `platformFee = (rentalFee * 2) / 100`
     - `withdrawableBalances[coordinator] += platformFee`
     - `withdrawableBalances[owner] += rentalFee - platformFee`
     - `withdrawableBalances[borrower] += deposit`
   - Transitions booking to `Resolved` and listing to `Available`.
9. **`openDispute(uint256 _bookingId, string calldata _ipfsEvidenceCID)`**
   - **Post-Return Case:** While `ReturnReported`, either `owner` or `borrower` may open a dispute.
   - **Non-Return Case:** While `InUse` and `block.timestamp > returnDeadline`, only `owner` may open a dispute.
   - Stores `_ipfsEvidenceCID`, transitions booking to `Disputed` (blocks `approveReturn`).
10. **`resolveDispute(uint256 _bookingId, uint256 _ownerDepositAward)`**
    - `coordinator` only; status must be `Disputed`.
    - **Post-Return (`returnReported == true`):** `0 <= _ownerDepositAward <= deposit`; resets listing to `Available`.
    - **Non-Return (`returnReported == false`):** Enforces `_ownerDepositAward == deposit` (0 deposit to Borrower); leaves listing `Unavailable`.
    - Applies 2% protocol fee on `rentalFee`:
      - `withdrawableBalances[coordinator] += platformFee`
      - `withdrawableBalances[owner] += (rentalFee - platformFee) + _ownerDepositAward`
      - `withdrawableBalances[borrower] += deposit - _ownerDepositAward`
    - Invariant: the 3 credited amounts sum to exactly `rentalFee + deposit`. Transitions booking to `Resolved`.
11. **`claimFunds()`**
    - Pull-payment withdrawal using **Checks-Effects-Interactions**:
      - Reads `amount = withdrawableBalances[msg.sender]`, reverts if `amount == 0`.
      - Resets `withdrawableBalances[msg.sender] = 0` **before** external transfer.
      - Sends ETH via `(bool ok, ) = payable(msg.sender).call{value: amount}("");` and reverts if `!ok`.

---

## 5. Public Read Getters & Counters (Free `Provider` Calls)

```solidity
address public immutable coordinator;
uint256 public listingCount;
uint256 public bookingCount;
mapping(address => User) public users;
mapping(uint256 => Listing) public listings;
mapping(uint256 => Booking) public bookings;
mapping(address => uint256) public withdrawableBalances;
```

*(Note: Client-side JavaScript handles availability filtering and `rentalFee` sorting using free `view` calls to avoid on-chain loop gas overhead.)*

---

## 6. Events (For Real-Time Ethers.js v6 UI Sync)

```solidity
event UserRegistered(address indexed user, string name, string ipfsAvatarCID);
event EquipmentListed(uint256 indexed listingId, address indexed owner, uint256 rentalFee, uint256 deposit, string ipfsDetailsCID);
event BookingCreated(uint256 indexed bookingId, uint256 indexed listingId, address indexed borrower, uint256 pickupDeadline, uint256 returnDeadline);
event PickupConfirmed(uint256 indexed bookingId, address indexed borrower);
event BookingCancelled(uint256 indexed bookingId, address indexed borrower);
event BookingExpired(uint256 indexed bookingId, address indexed triggeredBy);
event ReturnReported(uint256 indexed bookingId, address indexed borrower, string ipfsReturnCID);
event ReturnApproved(uint256 indexed bookingId, address indexed owner, uint256 platformFee);
event DisputeOpened(uint256 indexed bookingId, address indexed openedBy, bool isNonReturn, string ipfsEvidenceCID);
event DisputeResolved(uint256 indexed bookingId, uint256 ownerDepositAward, uint256 platformFee);
event FundsClaimed(address indexed recipient, uint256 amount);
```

---

## 7. Suggested Custom Errors

```solidity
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
```
