use azalea_buf::AzBuf;
use azalea_core::position::Vec3;
use azalea_entity::LookDirection;
use azalea_protocol_macros::ServerboundGamePacket;

#[derive(Clone, Debug, AzBuf, ServerboundGamePacket)]
pub struct ServerboundMoveVehicle {
    pub pos: Vec3,
    pub look_direction: LookDirection,
    // Instinct patch: 1.21.4 added this field (Sonar reads it for >= 1.21.4); azalea 0.11.0 lacked it.
    pub on_ground: bool,
}
