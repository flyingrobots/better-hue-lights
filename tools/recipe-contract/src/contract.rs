//! What the directives in the SDL mean. A field that lacks its limits, or has some that do not apply, is an error, so no
//! limit in the SDL can go missing on the way to the generated code.

use serde_json::Value;
use wesley_ir::{Field, TypeDefinition, TypeKind, WesleyIR};

/// The type marked with `@contract`.
pub struct Contract<'a> {
    pub definition: &'a TypeDefinition,
    pub draft_name: &'a str,
    pub optional: &'a str,
}

/// One schema to emit: the contract under one of its two names.
pub struct Root<'a> {
    pub name: &'a str,
    pub definition: &'a TypeDefinition,
    /// The field that can be left out in this version only.
    pub optional: Option<&'a str>,
}

/// What a field holds, with its limits.
pub enum Rule<'a> {
    Number {
        min: f64,
        max: f64,
    },
    Text {
        pattern: &'a str,
    },
    List {
        min: u32,
        max: u32,
        of: &'a TypeDefinition,
    },
    One(&'a TypeDefinition),
}

impl<'a> Contract<'a> {
    pub fn read(ir: &'a WesleyIR) -> Result<Self, String> {
        let mut marked = ir.types.iter().filter(|ty| !ty.directives.is_empty());
        let (Some(definition), None) = (marked.next(), marked.next()) else {
            return Err("exactly one type needs @contract".into());
        };
        let place = &definition.name;
        let values = only(&definition.directives, "contract", place)?;
        let text = |argument: &str| {
            values
                .get(argument)
                .and_then(Value::as_str)
                .ok_or_else(|| format!("{place}: @contract needs {argument}"))
        };
        let contract = Self {
            definition,
            draft_name: text("draft")?,
            optional: text("optional")?,
        };
        if !definition
            .fields
            .iter()
            .any(|field| field.name == contract.optional && !field.r#type.nullable)
        {
            return Err(format!("{place} requires no field {:?}", contract.optional));
        }
        Ok(contract)
    }

    pub fn recipe(&self) -> Root<'a> {
        Root {
            name: &self.definition.name,
            definition: self.definition,
            optional: None,
        }
    }

    pub fn draft(&self) -> Root<'a> {
        Root {
            name: self.draft_name,
            definition: self.definition,
            optional: Some(self.optional),
        }
    }
}

pub fn rule<'a>(ir: &'a WesleyIR, owner: &str, field: &'a Field) -> Result<Rule<'a>, String> {
    let place = format!("{owner}.{}", field.name);
    let ty = &field.r#type;
    if ty.list_wrappers.len() > 1 || ty.list_item_nullable == Some(true) {
        return Err(format!(
            "{place}: only a flat list without nulls is supported"
        ));
    }
    if ty.is_list {
        let values = only(&field.directives, "length", &place)?;
        let limit = |argument: &str| {
            values
                .get(argument)
                .and_then(Value::as_u64)
                .and_then(|value| u32::try_from(value).ok())
                .ok_or_else(|| format!("{place}: @length needs {argument}"))
        };
        return Ok(Rule::List {
            min: limit("min")?,
            max: limit("max")?,
            of: definition(ir, &ty.base, &place)?,
        });
    }
    match ty.base.as_str() {
        "Float" => {
            let values = only(&field.directives, "range", &place)?;
            let limit = |argument: &str| {
                values
                    .get(argument)
                    .and_then(Value::as_f64)
                    .ok_or_else(|| format!("{place}: @range needs {argument}"))
            };
            Ok(Rule::Number {
                min: limit("min")?,
                max: limit("max")?,
            })
        }
        "String" => {
            let pattern = only(&field.directives, "pattern", &place)?
                .get("source")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("{place}: @pattern needs source"))?;
            Ok(Rule::Text { pattern })
        }
        name if field.directives.is_empty() => Ok(Rule::One(definition(ir, name, &place)?)),
        _ => Err(format!("{place}: this type takes no directive")),
    }
}

/// The arguments of the one directive that belongs here.
fn only<'a, 'd>(
    directives: impl IntoIterator<Item = (&'d String, &'a Value)>,
    expected: &str,
    place: &str,
) -> Result<&'a Value, String> {
    let mut directives = directives.into_iter();
    match (directives.next(), directives.next()) {
        (Some((name, values)), None) if name == expected => Ok(values),
        _ => Err(format!(
            "{place}: expected @{expected} and no other directive"
        )),
    }
}

fn definition<'a>(ir: &'a WesleyIR, name: &str, place: &str) -> Result<&'a TypeDefinition, String> {
    ir.types
        .iter()
        .find(|ty| ty.name == name)
        .ok_or_else(|| format!("{place}: {name} is not supported"))
}

/// The value of an enum that names one kind of layer.
pub fn single_value(ty: &TypeDefinition) -> Result<&str, String> {
    match (ty.kind, ty.enum_values.as_slice()) {
        (TypeKind::Enum, [value]) => Ok(value),
        _ => Err(format!("{}: expected an enum with one value", ty.name)),
    }
}

/// The members of a union, in the order of the SDL.
pub fn members<'a>(
    ir: &'a WesleyIR,
    union: &'a TypeDefinition,
) -> Result<Vec<&'a TypeDefinition>, String> {
    union
        .union_members
        .iter()
        .map(|name| definition(ir, name, &union.name))
        .collect()
}
