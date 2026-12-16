from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Self, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

T = TypeVar("T", bound="OutboundRule")


@_attrs_define
class OutboundRule:
    """
    Attributes:
        to (list[str]): The destinations the rule admits: `*`, IPs, CIDRs, host names (that name only), or
            `*.example.com` for every name under `example.com` but not `example.com` itself. Host names match the TLS server
            name (including Postgres over TLS) or HTTP `Host` a connection carries.
        ports (list[str] | Unset): The ports the rule admits connections to: ports, inclusive ranges `low-high`, or `*`
            for every port. Defaults to `["*"]`.
    """

    to: list[str]
    ports: list[str] | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        to = self.to

        ports: list[str] | Unset = UNSET
        if not isinstance(self.ports, Unset):
            ports = self.ports

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "to": to,
            }
        )
        if ports is not UNSET:
            field_dict["ports"] = ports

        return field_dict

    @classmethod
    def from_dict(cls, src_dict: Mapping[str, Any]) -> Self:
        d = dict(src_dict)
        to = cast(list[str], d.pop("to"))

        ports = cast(list[str], d.pop("ports", UNSET))

        outbound_rule = cls(
            to=to,
            ports=ports,
        )

        outbound_rule.additional_properties = d
        return outbound_rule

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
