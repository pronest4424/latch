// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {MLDSA44Verifier} from "../src/verifiers/MLDSA44Verifier.sol";
import {SLHDSASha2128sVerifier} from "../src/verifiers/SLHDSASha2128sVerifier.sol";

/// @notice NIST ACVP sigVer vectors (FIPS 204 ML-DSA-44, FIPS 205 SLH-DSA-SHA2-128s) for the interface Latch uses:
///         external, pure mode, with a context string. Fixtures: test/fixtures/acvp-*.json, written by
///         scripts/acvp-fetch.mjs from github.com/usnistgov/ACVP-Server at a pinned commit (see `source` in the files).
///         Each case must give exactly NIST's expected result: valid signatures verify, and every modified signature,
///         modified message, too-short or too-long signature is refused (false, never a revert).
///         Passing these vectors is a correctness check, not a CAVP/CMVP validation.
contract ACVPTest is Test {
    struct Case {
        uint256 tcId;
        bool ok;
        bytes pk;
        bytes msg_;
        bytes ctx;
        bytes sig;
    }

    function _case(string memory json, uint256 i) internal pure returns (Case memory c) {
        string memory p = string.concat(".cases[", vm.toString(i), "]");
        c.tcId = vm.parseJsonUint(json, string.concat(p, ".tcId"));
        c.ok = vm.parseJsonBool(json, string.concat(p, ".ok"));
        c.pk = vm.parseJsonBytes(json, string.concat(p, ".pk"));
        c.msg_ = vm.parseJsonBytes(json, string.concat(p, ".msg"));
        c.ctx = vm.parseJsonBytes(json, string.concat(p, ".ctx"));
        c.sig = vm.parseJsonBytes(json, string.concat(p, ".sig"));
    }

    function test_acvp_mldsa44_sigVer() public {
        MLDSA44Verifier v = new MLDSA44Verifier();
        string memory json = vm.readFile("test/fixtures/acvp-mldsa44.json");
        assertEq(vm.parseJsonString(json, ".parameterSet"), "ML-DSA-44");
        uint256 n = vm.parseJsonUint(json, ".count");
        assertEq(n, 15);
        uint256 valid;
        for (uint256 i; i < n; i++) {
            Case memory c = _case(json, i);
            bool got = v.verify(c.pk, c.msg_, c.ctx, c.sig);
            // one line per case, read by scripts/acvp-report.mjs
            emit log_named_string(string.concat("ML-DSA-44 tcId ", vm.toString(c.tcId)), got ? "accept" : "reject");
            assertEq(got, c.ok, string.concat("ML-DSA-44 tcId ", vm.toString(c.tcId)));
            // the expanded-key path Latch accounts use must agree
            assertEq(v.verifyExpanded(v.expandKey(c.pk), c.msg_, c.ctx, c.sig), c.ok);
            if (c.ok) valid++;
        }
        emit log_named_uint("ML-DSA-44 ACVP cases matched", n);
        emit log_named_uint("of which valid signatures", valid);
    }

    function test_acvp_slhdsa128s_sigVer() public {
        SLHDSASha2128sVerifier v = new SLHDSASha2128sVerifier();
        string memory json = vm.readFile("test/fixtures/acvp-slhdsa128s.json");
        assertEq(vm.parseJsonString(json, ".parameterSet"), "SLH-DSA-SHA2-128s");
        uint256 n = vm.parseJsonUint(json, ".count");
        assertEq(n, 14);
        uint256 valid;
        for (uint256 i; i < n; i++) {
            Case memory c = _case(json, i);
            bool got = v.verify(c.pk, c.msg_, c.ctx, c.sig);
            emit log_named_string(string.concat("SLH-DSA-SHA2-128s tcId ", vm.toString(c.tcId)), got ? "accept" : "reject");
            assertEq(got, c.ok, string.concat("SLH-DSA-SHA2-128s tcId ", vm.toString(c.tcId)));
            if (c.ok) valid++;
        }
        emit log_named_uint("SLH-DSA-SHA2-128s ACVP cases matched", n);
        emit log_named_uint("of which valid signatures", valid);
    }
}
