from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, Self, TypeVar, cast

from attrs import define as _attrs_define

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.allow_rule import AllowRule
    from ..models.outbound_rule import OutboundRule


T = TypeVar("T", bound="NetworkPolicy")


@_attrs_define
class NetworkPolicy:
    """Who may reach the sandbox through its URL, and what the sandbox may reach in turn. Each direction is restricted only
    when its allowlist is given; an empty allowlist admits nothing. Responses carry both allowlists, null for a
    direction that is not restricted.

        Attributes:
            inbound_allowlist (list[AllowRule] | None | Unset): Who may reach the sandbox through its URL. Without it, every
                port is open to everyone. With it, every inbound request is blocked except those a rule admits: a request is
                admitted when a rule covers its port and its client. Rules can overlap; if any rule covering a request has
                `requires_token`, the request must present the token, even where another covering rule needs none.

                The sandbox's agent port (57468, which the SDKs and the agent URL use) is never filtered; the agent
                authenticates every request itself.
            outbound_allowlist (list[OutboundRule] | None | Unset): What the sandbox may open connections to. Without it,
                any public address. With it, a TCP connection is admitted only when a rule covers its destination and port, and
                every other connection is refused; UDP is never admitted, DNS aside.

                The sandbox's DNS queries, to whichever server, are answered by the node: only names a rule admits resolve, to
                their public addresses. A connection is checked against its address, or else against the TLS server name (SNI)
                or HTTP `Host` it carries, so a host name rule only admits connections that carry the name: HTTPS, HTTP and
                Postgres over TLS (`sslmode=require` or stricter), but not, say, MySQL, Redis or SSH, which need an IP or CIDR
                rule. The node resolves the name itself and connects to one of its addresses. Private, loopback and link-local
                addresses are never reachable, whatever the rules say.
    """

    inbound_allowlist: list[AllowRule] | None | Unset = UNSET
    outbound_allowlist: list[OutboundRule] | None | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        inbound_allowlist: list[dict[str, Any]] | None | Unset
        if isinstance(self.inbound_allowlist, Unset):
            inbound_allowlist = UNSET
        elif isinstance(self.inbound_allowlist, list):
            inbound_allowlist = []
            for inbound_allowlist_type_0_item_data in self.inbound_allowlist:
                inbound_allowlist_type_0_item = (
                    inbound_allowlist_type_0_item_data.to_dict()
                )
                inbound_allowlist.append(inbound_allowlist_type_0_item)

        else:
            inbound_allowlist = self.inbound_allowlist

        outbound_allowlist: list[dict[str, Any]] | None | Unset
        if isinstance(self.outbound_allowlist, Unset):
            outbound_allowlist = UNSET
        elif isinstance(self.outbound_allowlist, list):
            outbound_allowlist = []
            for outbound_allowlist_type_0_item_data in self.outbound_allowlist:
                outbound_allowlist_type_0_item = (
                    outbound_allowlist_type_0_item_data.to_dict()
                )
                outbound_allowlist.append(outbound_allowlist_type_0_item)

        else:
            outbound_allowlist = self.outbound_allowlist

        field_dict: dict[str, Any] = {}

        field_dict.update({})
        if inbound_allowlist is not UNSET:
            field_dict["inbound_allowlist"] = inbound_allowlist
        if outbound_allowlist is not UNSET:
            field_dict["outbound_allowlist"] = outbound_allowlist

        return field_dict

    @classmethod
    def from_dict(cls, src_dict: Mapping[str, Any]) -> Self:
        from ..models.allow_rule import AllowRule
        from ..models.outbound_rule import OutboundRule

        d = dict(src_dict)

        def _parse_inbound_allowlist(data: object) -> list[AllowRule] | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, list):
                    raise TypeError()
                inbound_allowlist_type_0 = []
                _inbound_allowlist_type_0 = data
                for inbound_allowlist_type_0_item_data in _inbound_allowlist_type_0:
                    inbound_allowlist_type_0_item = AllowRule.from_dict(
                        inbound_allowlist_type_0_item_data
                    )

                    inbound_allowlist_type_0.append(inbound_allowlist_type_0_item)

                return inbound_allowlist_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(list[AllowRule] | None | Unset, data)

        inbound_allowlist = _parse_inbound_allowlist(d.pop("inbound_allowlist", UNSET))

        def _parse_outbound_allowlist(
            data: object,
        ) -> list[OutboundRule] | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, list):
                    raise TypeError()
                outbound_allowlist_type_0 = []
                _outbound_allowlist_type_0 = data
                for outbound_allowlist_type_0_item_data in _outbound_allowlist_type_0:
                    outbound_allowlist_type_0_item = OutboundRule.from_dict(
                        outbound_allowlist_type_0_item_data
                    )

                    outbound_allowlist_type_0.append(outbound_allowlist_type_0_item)

                return outbound_allowlist_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(list[OutboundRule] | None | Unset, data)

        outbound_allowlist = _parse_outbound_allowlist(
            d.pop("outbound_allowlist", UNSET)
        )

        network_policy = cls(
            inbound_allowlist=inbound_allowlist,
            outbound_allowlist=outbound_allowlist,
        )

        return network_policy
