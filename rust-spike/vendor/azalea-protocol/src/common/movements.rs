use std::io::{self, Cursor, Write};

use azalea_buf::{AzBuf, AzaleaRead, AzaleaWrite, BufReadError};
use azalea_core::position::Vec3;
use azalea_entity::LookDirection;

/// The updated position, velocity, and rotations for an entity.
///
/// Often, this field comes alongside a [`RelativeMovements`] field, which
/// specifies which parts of this struct should be treated as relative.
#[derive(AzBuf, Clone, Debug)]
pub struct PositionMoveRotation {
    pub pos: Vec3,
    /// The updated delta movement (velocity).
    pub delta: Vec3,
    pub look_direction: LookDirection,
}

#[derive(Debug, Clone)]
pub struct RelativeMovements {
    pub x: bool,
    pub y: bool,
    pub z: bool,
    pub y_rot: bool,
    pub x_rot: bool,
    pub delta_x: bool,
    pub delta_y: bool,
    pub delta_z: bool,
    pub rotate_delta: bool,
}

// AFK-spike patch: vanilla 1.21.2+ writes these flags as a big-endian int
// (bit 0 = x, bit 1 = y, ...). Upstream 0.11.0 read it as a 4-byte bitset in
// byte order, so the y flag (bit 1, in the LAST byte) was never seen and every
// relative teleport (Sonar sends one) was applied as an absolute position.
impl AzaleaRead for RelativeMovements {
    fn azalea_read(buf: &mut Cursor<&[u8]>) -> Result<Self, BufReadError> {
        let f = u32::azalea_read(buf)?;
        let b = |i: u32| (f >> i) & 1 == 1;
        Ok(RelativeMovements {
            x: b(0),
            y: b(1),
            z: b(2),
            y_rot: b(3),
            x_rot: b(4),
            delta_x: b(5),
            delta_y: b(6),
            delta_z: b(7),
            rotate_delta: b(8),
        })
    }
}

impl AzaleaWrite for RelativeMovements {
    fn azalea_write(&self, buf: &mut impl Write) -> Result<(), io::Error> {
        let mut f: u32 = 0;
        for (i, v) in [
            self.x, self.y, self.z, self.y_rot, self.x_rot,
            self.delta_x, self.delta_y, self.delta_z, self.rotate_delta,
        ]
        .iter()
        .enumerate()
        {
            if *v {
                f |= 1 << i;
            }
        }
        f.azalea_write(buf)
    }
}
