// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {CampusRentalEscrow} from "../src/CampusRentalEscrow.sol";

contract CampusRentalEscrowTest is Test {
    event BookingCreated(
        uint256 indexed bookingId,
        uint256 indexed listingId,
        address indexed borrower,
        uint256 pickupDeadline,
        uint256 returnDeadline
    );
    event ReturnApproved(uint256 indexed bookingId, address indexed owner, uint256 platformFee);
    event DisputeResolved(uint256 indexed bookingId, uint256 ownerDepositAward, uint256 platformFee);
    event FundsClaimed(address indexed recipient, uint256 amount);

    CampusRentalEscrow internal escrow;
    address internal coordinator = makeAddr("coordinator");
    address internal owner = makeAddr("owner");
    address internal borrower = makeAddr("borrower");
    address internal visitor = makeAddr("visitor");
    uint256 internal constant FEE = 0.02 ether;
    uint256 internal constant DEPOSIT = 0.08 ether;
    uint256 internal constant TOTAL = FEE + DEPOSIT;
    uint256 internal constant PICKUP = 200;
    uint256 internal constant RETURN = 300;

    function setUp() public {
        vm.warp(100);
        vm.prank(coordinator);
        escrow = new CampusRentalEscrow();
        vm.deal(borrower, 1 ether);
        vm.prank(owner);
        escrow.registerUser("Owner", "owner-avatar");
        vm.prank(borrower);
        escrow.registerUser("Borrower", "borrower-avatar");
        vm.prank(owner);
        escrow.listEquipment(FEE, DEPOSIT, "equipment-metadata");
    }

    function testRegistryAndCoordinatorIsolation() public {
        assertEq(escrow.coordinator(), coordinator);
        (string memory name, string memory cid, bool registered) = escrow.users(owner);
        assertEq(name, "Owner");
        assertEq(cid, "owner-avatar");
        assertTrue(registered);

        vm.startPrank(coordinator);
        vm.expectRevert(CampusRentalEscrow.CoordinatorCannotParticipate.selector);
        escrow.registerUser("Admin", "avatar");
        vm.expectRevert(CampusRentalEscrow.CoordinatorCannotParticipate.selector);
        escrow.listEquipment(FEE, DEPOSIT, "equipment");
        vm.expectRevert(CampusRentalEscrow.CoordinatorCannotParticipate.selector);
        escrow.bookEquipment(1, PICKUP, RETURN);
        vm.stopPrank();

        vm.prank(owner);
        vm.expectRevert(CampusRentalEscrow.AlreadyRegistered.selector);
        escrow.registerUser("Again", "avatar");
        vm.prank(visitor);
        vm.expectRevert(CampusRentalEscrow.InvalidInput.selector);
        escrow.registerUser("Visitor", "");
        vm.prank(visitor);
        vm.expectRevert(CampusRentalEscrow.NotRegistered.selector);
        escrow.listEquipment(FEE, DEPOSIT, "equipment");
        vm.prank(visitor);
        vm.expectRevert(CampusRentalEscrow.NotRegistered.selector);
        escrow.bookEquipment(1, PICKUP, RETURN);
    }

    function testListingAndBookingValidation() public {
        vm.startPrank(owner);
        vm.expectRevert(CampusRentalEscrow.InvalidInput.selector);
        escrow.listEquipment(0, DEPOSIT, "equipment");
        vm.expectRevert(CampusRentalEscrow.InvalidInput.selector);
        escrow.listEquipment(FEE, 0, "equipment");
        vm.expectRevert(CampusRentalEscrow.InvalidInput.selector);
        escrow.listEquipment(FEE, DEPOSIT, "");
        vm.expectRevert(CampusRentalEscrow.InvalidInput.selector);
        escrow.listEquipment(type(uint256).max, DEPOSIT, "equipment");
        vm.expectRevert(CampusRentalEscrow.CannotBookOwnListing.selector);
        escrow.bookEquipment(1, PICKUP, RETURN);
        vm.stopPrank();

        vm.startPrank(borrower);
        vm.expectRevert(CampusRentalEscrow.ListingNotFound.selector);
        escrow.bookEquipment(0, PICKUP, RETURN);
        vm.expectRevert(CampusRentalEscrow.InvalidDeadlines.selector);
        escrow.bookEquipment(1, block.timestamp, RETURN);
        vm.expectRevert(CampusRentalEscrow.InvalidDeadlines.selector);
        escrow.bookEquipment(1, PICKUP, PICKUP);
        vm.expectRevert(CampusRentalEscrow.IncorrectPaymentAmount.selector);
        escrow.bookEquipment{value: TOTAL - 1}(1, PICKUP, RETURN);
        vm.expectRevert(CampusRentalEscrow.IncorrectPaymentAmount.selector);
        escrow.bookEquipment{value: TOTAL + 1}(1, PICKUP, RETURN);
        vm.stopPrank();
        assertEq(escrow.bookingCount(), 0);

        _book();
        vm.prank(borrower);
        vm.expectRevert(CampusRentalEscrow.ListingNotAvailable.selector);
        escrow.bookEquipment{value: TOTAL}(1, PICKUP, RETURN);
        assertEq(address(escrow).balance, TOTAL);
        _assertStatus(CampusRentalEscrow.BookingStatus.Booked, CampusRentalEscrow.ListingStatus.Unavailable);
    }

    function testDifferentBookingsAllowOppositeRoles() public {
        vm.prank(borrower);
        escrow.listEquipment(FEE, DEPOSIT, "other-equipment");
        vm.deal(owner, TOTAL);
        vm.prank(owner);
        escrow.bookEquipment{value: TOTAL}(2, PICKUP, RETURN);
        _book();
        assertEq(escrow.listingCount(), 2);
        assertEq(escrow.bookingCount(), 2);
    }

    function testRebookingAfterDisputePreservesHistoryAndStartsWithEmptyEvidence() public {
        _pickUp();
        vm.prank(borrower);
        escrow.reportReturn(1, "first-return");
        vm.prank(owner);
        escrow.openDispute(1, "first-evidence");
        vm.prank(coordinator);
        escrow.resolveDispute(1, DEPOSIT / 2);

        vm.deal(visitor, TOTAL);
        vm.startPrank(visitor);
        escrow.registerUser("Next borrower", "next-avatar");
        vm.expectEmit(true, true, true, true, address(escrow));
        emit BookingCreated(2, 1, visitor, PICKUP + 1, RETURN + 1);
        escrow.bookEquipment{value: TOTAL}(1, PICKUP + 1, RETURN + 1);
        vm.stopPrank();

        (
            uint256 id,
            uint256 listingId,
            address storedOwner,
            address storedBorrower,
            uint256 fee,
            uint256 deposit,
            uint256 pickup,
            uint256 due,
            string memory returnCID,
            string memory evidenceCID,
            bool reported,
            CampusRentalEscrow.BookingStatus status
        ) = escrow.bookings(2);
        assertEq(id, 2);
        assertEq(listingId, 1);
        assertEq(storedOwner, owner);
        assertEq(storedBorrower, visitor);
        assertEq(fee, FEE);
        assertEq(deposit, DEPOSIT);
        assertEq(pickup, PICKUP + 1);
        assertEq(due, RETURN + 1);
        assertEq(returnCID, "");
        assertEq(evidenceCID, "");
        assertFalse(reported);
        assertEq(uint256(status), uint256(CampusRentalEscrow.BookingStatus.Booked));

        (,,,,,,,, returnCID, evidenceCID, reported, status) = escrow.bookings(1);
        assertEq(returnCID, "first-return");
        assertEq(evidenceCID, "first-evidence");
        assertTrue(reported);
        assertEq(uint256(status), uint256(CampusRentalEscrow.BookingStatus.Resolved));
    }

    function testClaimsLeaveOtherListingEscrowFullyFunded() public {
        _pickUp();
        // The same wallets trade places on a second listing with different Wei amounts.
        vm.prank(borrower);
        escrow.listEquipment(99, 100, "other-equipment");
        vm.deal(owner, 199);
        vm.prank(owner);
        escrow.bookEquipment{value: 199}(2, PICKUP, RETURN);

        vm.prank(borrower);
        escrow.reportReturn(1, "proof");
        vm.prank(owner);
        escrow.approveReturn(1);
        _claim(owner, FEE - FEE / 50);
        _claim(borrower, DEPOSIT);
        _claim(coordinator, FEE / 50);
        assertEq(address(escrow).balance, 199);
        (,,,,, CampusRentalEscrow.ListingStatus availability) = escrow.listings(2);
        assertEq(uint256(availability), uint256(CampusRentalEscrow.ListingStatus.Unavailable));

        vm.prank(owner);
        escrow.cancelBooking(2);
        _claim(owner, 199);
        assertEq(address(escrow).balance, 0);
    }

    function testCancellationCreditsFullRefundAndAllowsRebooking() public {
        _book();
        vm.prank(owner);
        vm.expectRevert(CampusRentalEscrow.UnauthorizedCaller.selector);
        escrow.cancelBooking(1);
        vm.prank(borrower);
        escrow.cancelBooking(1);
        _assertStatus(CampusRentalEscrow.BookingStatus.Cancelled, CampusRentalEscrow.ListingStatus.Available);
        assertEq(escrow.withdrawableBalances(borrower), TOTAL);
        assertEq(address(escrow).balance, TOTAL);

        _book();
        assertEq(escrow.bookingCount(), 2);
        vm.prank(borrower);
        escrow.claimFunds();
        assertEq(address(escrow).balance, TOTAL);
    }

    function testExpiryAtPickupDeadlineAndUnauthorizedCalls() public {
        _book();
        vm.prank(owner);
        vm.expectRevert(CampusRentalEscrow.DeadlineNotReached.selector);
        escrow.expireBooking(1);
        vm.prank(owner);
        vm.expectRevert(CampusRentalEscrow.UnauthorizedCaller.selector);
        escrow.confirmPickup(1);
        vm.warp(PICKUP);
        vm.startPrank(borrower);
        vm.expectRevert(CampusRentalEscrow.DeadlinePassed.selector);
        escrow.confirmPickup(1);
        vm.expectRevert(CampusRentalEscrow.DeadlinePassed.selector);
        escrow.cancelBooking(1);
        vm.stopPrank();
        vm.prank(visitor);
        vm.expectRevert(CampusRentalEscrow.UnauthorizedCaller.selector);
        escrow.expireBooking(1);
        vm.prank(owner);
        escrow.expireBooking(1);
        _assertStatus(CampusRentalEscrow.BookingStatus.Expired, CampusRentalEscrow.ListingStatus.Available);
        assertEq(escrow.withdrawableBalances(borrower), TOTAL);
    }

    function testLateReturnAndNormalSettlementUsePullPayments() public {
        _pickUp();
        vm.warp(RETURN + 1);
        vm.prank(owner);
        vm.expectRevert(CampusRentalEscrow.UnauthorizedCaller.selector);
        escrow.reportReturn(1, "proof");
        vm.prank(borrower);
        escrow.reportReturn(1, "proof");
        vm.prank(borrower);
        vm.expectRevert(CampusRentalEscrow.UnauthorizedCaller.selector);
        escrow.approveReturn(1);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit ReturnApproved(1, owner, 0.0004 ether);
        vm.prank(owner);
        escrow.approveReturn(1);
        _assertStatus(CampusRentalEscrow.BookingStatus.Resolved, CampusRentalEscrow.ListingStatus.Available);
        assertEq(address(escrow).balance, TOTAL);
        _assertCredits(0.0004 ether, 0.0196 ether, DEPOSIT);

        _claim(coordinator, 0.0004 ether);
        _claim(owner, 0.0196 ether);
        _claim(borrower, DEPOSIT);
        assertEq(address(escrow).balance, 0);
        vm.prank(borrower);
        vm.expectRevert(CampusRentalEscrow.NoFundsToClaim.selector);
        escrow.claimFunds();
    }

    function testFuzzPostReturnAwardConservesEscrow(uint256 award) public {
        award = bound(award, 0, DEPOSIT);
        _pickUp();
        vm.prank(borrower);
        escrow.reportReturn(1, "return-proof");
        vm.prank(borrower);
        escrow.openDispute(1, "borrower-evidence");
        vm.prank(owner);
        vm.expectRevert(CampusRentalEscrow.InvalidBookingState.selector);
        escrow.approveReturn(1);
        vm.prank(owner);
        vm.expectRevert(CampusRentalEscrow.OnlyCoordinator.selector);
        escrow.resolveDispute(1, award);
        vm.prank(coordinator);
        vm.expectRevert(CampusRentalEscrow.InvalidDepositAward.selector);
        escrow.resolveDispute(1, DEPOSIT + 1);

        vm.expectEmit(true, false, false, true, address(escrow));
        emit DisputeResolved(1, award, 0.0004 ether);
        vm.prank(coordinator);
        escrow.resolveDispute(1, award);
        _assertStatus(CampusRentalEscrow.BookingStatus.Resolved, CampusRentalEscrow.ListingStatus.Available);
        _assertCredits(0.0004 ether, 0.0196 ether + award, DEPOSIT - award);
    }

    function testNonReturnRequiresOverdueOwnerAndFullAward() public {
        _pickUp();
        vm.warp(RETURN);
        vm.prank(owner);
        vm.expectRevert(CampusRentalEscrow.DeadlineNotReached.selector);
        escrow.openDispute(1, "owner-evidence");
        vm.warp(RETURN + 1);
        vm.prank(borrower);
        vm.expectRevert(CampusRentalEscrow.UnauthorizedCaller.selector);
        escrow.openDispute(1, "borrower-evidence");
        vm.prank(owner);
        escrow.openDispute(1, "owner-evidence");
        vm.prank(borrower);
        vm.expectRevert(CampusRentalEscrow.InvalidBookingState.selector);
        escrow.reportReturn(1, "late-proof");
        vm.prank(coordinator);
        vm.expectRevert(CampusRentalEscrow.InvalidDepositAward.selector);
        escrow.resolveDispute(1, DEPOSIT - 1);
        vm.prank(coordinator);
        escrow.resolveDispute(1, DEPOSIT);
        _assertStatus(CampusRentalEscrow.BookingStatus.Resolved, CampusRentalEscrow.ListingStatus.Unavailable);
        _assertCredits(0.0004 ether, 0.0996 ether, 0);
    }

    function testFeeRoundsDownWithoutLosingWei() public {
        vm.prank(owner);
        escrow.listEquipment(99, 100, "small-equipment");
        vm.startPrank(borrower);
        escrow.bookEquipment{value: 199}(2, PICKUP, RETURN);
        escrow.confirmPickup(1);
        escrow.reportReturn(1, "proof");
        vm.stopPrank();
        vm.prank(owner);
        escrow.approveReturn(1);
        _assertCredits(1, 98, 100);
    }

    function testTransferRevertPreservesCredit() public {
        _book();
        vm.prank(borrower);
        escrow.cancelBooking(1);
        vm.etch(borrower, hex"60006000fd");
        vm.prank(borrower);
        vm.expectRevert(CampusRentalEscrow.TransferFailed.selector);
        escrow.claimFunds();
        assertEq(escrow.withdrawableBalances(borrower), TOTAL);
        assertEq(address(escrow).balance, TOTAL);
    }

    function _book() internal {
        vm.prank(borrower);
        escrow.bookEquipment{value: TOTAL}(1, PICKUP, RETURN);
    }

    function _pickUp() internal {
        _book();
        vm.prank(borrower);
        escrow.confirmPickup(1);
    }

    function _assertCredits(uint256 coordinatorCredit, uint256 ownerCredit, uint256 borrowerCredit) internal view {
        assertEq(escrow.withdrawableBalances(coordinator), coordinatorCredit);
        assertEq(escrow.withdrawableBalances(owner), ownerCredit);
        assertEq(escrow.withdrawableBalances(borrower), borrowerCredit);
        assertEq(coordinatorCredit + ownerCredit + borrowerCredit, address(escrow).balance);
    }

    function _assertStatus(
        CampusRentalEscrow.BookingStatus bookingStatus,
        CampusRentalEscrow.ListingStatus listingStatus
    ) internal view {
        (,,,,,,,,,,, CampusRentalEscrow.BookingStatus status) = escrow.bookings(1);
        (,,,,, CampusRentalEscrow.ListingStatus availability) = escrow.listings(1);
        assertEq(uint256(status), uint256(bookingStatus));
        assertEq(uint256(availability), uint256(listingStatus));
    }

    function _claim(address recipient, uint256 amount) internal {
        uint256 before = recipient.balance;
        vm.expectEmit(true, false, false, true, address(escrow));
        emit FundsClaimed(recipient, amount);
        vm.prank(recipient);
        escrow.claimFunds();
        assertEq(recipient.balance, before + amount);
        assertEq(escrow.withdrawableBalances(recipient), 0);
    }
}
