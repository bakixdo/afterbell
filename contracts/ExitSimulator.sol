// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title ExitSimulator
/// @notice NEVER DEPLOYED. Its runtime bytecode is injected at a throwaway address via
///         eth_call state overrides so AFTERBELL can execute the real pool swaps of an exit
///         route against a pinned block, with a balance override for the input token.
///         Every call reverts-free and returns the measured output; no state persists.
interface IUniswapV2PairLike {
    function token0() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes calldata data) external;
}

interface IUniswapV3PoolLike {
    function token0() external view returns (address);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

interface IERC20Like {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

contract ExitSimulator {
    uint160 internal constant MIN_SQRT_RATIO_PLUS_ONE = 4295128740;
    uint160 internal constant MAX_SQRT_RATIO_MINUS_ONE = 1461446703485210103287273052203988822378723970341;

    struct Leg {
        uint8 kind; // 2 = uniswap v2 pair, 3 = uniswap v3 pool
        address pool;
        address tokenIn;
        address tokenOut;
    }

    address internal activeV3Pool;

    /// @return outputs amount received after each leg (measured by balance deltas)
    /// @return gasUsed execution gas consumed by the swaps
    function simulate(Leg[] calldata legs, uint256 amountIn) external returns (uint256[] memory outputs, uint256 gasUsed) {
        outputs = new uint256[](legs.length);
        uint256 g0 = gasleft();
        uint256 amount = amountIn;
        for (uint256 i = 0; i < legs.length; i++) {
            Leg calldata leg = legs[i];
            uint256 before = IERC20Like(leg.tokenOut).balanceOf(address(this));
            if (leg.kind == 2) {
                _v2(leg, amount);
            } else if (leg.kind == 3) {
                _v3(leg, amount);
            } else {
                revert("leg kind");
            }
            amount = IERC20Like(leg.tokenOut).balanceOf(address(this)) - before;
            outputs[i] = amount;
        }
        gasUsed = g0 - gasleft();
    }

    function _v2(Leg calldata leg, uint256 amountIn) internal {
        IUniswapV2PairLike pair = IUniswapV2PairLike(leg.pool);
        require(IERC20Like(leg.tokenIn).transfer(leg.pool, amountIn), "transfer");
        (uint112 r0, uint112 r1,) = pair.getReserves();
        bool zeroForOne = pair.token0() == leg.tokenIn;
        (uint256 rIn, uint256 rOut) = zeroForOne ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
        // actual input received by the pair (handles fee-on-transfer tokens)
        uint256 received = IERC20Like(leg.tokenIn).balanceOf(leg.pool) - rIn;
        uint256 inWithFee = received * 997;
        uint256 out = (inWithFee * rOut) / (rIn * 1000 + inWithFee);
        (uint256 o0, uint256 o1) = zeroForOne ? (uint256(0), out) : (out, uint256(0));
        pair.swap(o0, o1, address(this), "");
    }

    function _v3(Leg calldata leg, uint256 amountIn) internal {
        IUniswapV3PoolLike pool = IUniswapV3PoolLike(leg.pool);
        bool zeroForOne = pool.token0() == leg.tokenIn;
        activeV3Pool = leg.pool;
        pool.swap(address(this), zeroForOne, int256(amountIn), zeroForOne ? MIN_SQRT_RATIO_PLUS_ONE : MAX_SQRT_RATIO_MINUS_ONE, abi.encode(leg.tokenIn));
        activeV3Pool = address(0);
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        require(msg.sender == activeV3Pool, "callback");
        address tokenIn = abi.decode(data, (address));
        uint256 owed = uint256(amount0Delta > 0 ? amount0Delta : amount1Delta);
        require(IERC20Like(tokenIn).transfer(msg.sender, owed), "pay");
    }
}
